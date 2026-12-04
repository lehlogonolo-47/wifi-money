import { getRoundedNumber } from '@/components/shared';
import { applyMiddleware, createStore } from 'redux';
import { thunk } from 'redux-thunk';
import { getLocalizedErrorMessage } from '@/constants/backend-error-messages';
import { createError } from '../../../utils/error';
import { observer as globalObserver } from '../../../utils/observer';
import { api_base } from '../../api/api-base';
import { checkBlocksForProposalRequest, doUntilDone } from '../utils/helpers';
import { expectInitArg } from '../utils/sanitize';
import { proposalsReady, start } from './state/actions';
import * as constants from './state/constants';
import rootReducer from './state/reducers';
import Balance from './Balance';
import OpenContract from './OpenContract';
import Proposal from './Proposal';
import Purchase from './Purchase';
import Sell from './Sell';
import Ticks from './Ticks';
import Total from './Total';

const watchBefore = store =>
    watchScope({
        store,
        stopScope: constants.DURING_PURCHASE,
        passScope: constants.BEFORE_PURCHASE,
        passFlag: 'proposalsReady',
    });

const watchDuring = store =>
    watchScope({
        store,
        stopScope: constants.STOP,
        passScope: constants.DURING_PURCHASE,
        passFlag: 'openContract',
    });

/* The watchScope function is called randomly and resets the prevTick
 * which leads to the same problem we try to solve. So prevTick is isolated
 */
let prevTick;
const watchScope = ({ store, stopScope, passScope, passFlag }) => {
    // in case watch is called after stop is fired
    const currentScope = store.getState().scope;
    if (currentScope === stopScope || currentScope === constants.STOP) {
        return Promise.resolve(false);
    }
    return new Promise(resolve => {
        const unsubscribe = store.subscribe(() => {
            const newState = store.getState();

            if (newState.newTick === prevTick) return;
            prevTick = newState.newTick;

            if (newState.scope === passScope && newState[passFlag]) {
                unsubscribe();
                resolve(true);
            }

            if (newState.scope === stopScope || newState.scope === constants.STOP) {
                unsubscribe();
                resolve(false);
            }
        });
    });
};

export default class TradeEngine extends Balance(Purchase(Sell(OpenContract(Proposal(Ticks(Total(class {}))))))) {
    constructor($scope) {
        super();
        this.observer = $scope.observer;
        this.$scope = $scope;
        this.activeContracts = new Map();
        this.settledBatchContracts = [];
        this.batchPurchasedCount = 0;
        this.transactionRecoveryTimeouts = new Map();
        this.observe();
        this.data = {
            contract: {},
            contracts: {},
            proposals: [],
        };
        this.subscription_id_for_accumulators = null;
        this.is_proposal_requested_for_accumulators = false;
        this.store = createStore(rootReducer, applyMiddleware(thunk));
    }

    init(...args) {
        const [token, options] = expectInitArg(args);
        const { symbol } = options;

        this.initArgs = args;
        this.options = options;
        this.startPromise = this.loginAndGetBalance(token);

        if (!this.checkTicksPromiseExists()) this.watchTicks(symbol);
    }

    start(tradeOptions) {
        if (!this.options) {
            throw createError('NotInitialized', getLocalizedErrorMessage('NotInitialized'));
        }

        globalObserver.emit('bot.running');

        const validated_trade_options = this.validateTradeOptions(tradeOptions);

        this.tradeOptions = { ...validated_trade_options, symbol: this.options.symbol };
        this.batchPurchasedCount = 0;
        this.settledBatchContracts = [];
        this.store.dispatch(start());
        this.checkLimits(validated_trade_options);

        this.makeDirectPurchaseDecision();
    }

    hasActiveContracts() {
        return this.activeContracts.size > 0 || Boolean(this.contractId);
    }

    getActiveContractsCount() {
        return this.activeContracts.size;
    }

    getOpenContractsProfit() {
        let total = 0;
        let currency = this.tradeOptions?.currency || this.accountInfo?.currency || 'USD';

        this.activeContracts.forEach(entry => {
            const contract = entry?.contract;
            if (!contract) return;
            if (contract.currency) currency = contract.currency;

            if (contract.profit !== undefined && contract.profit !== null) {
                total += Number(contract.profit) || 0;
            } else if (contract.bid_price !== undefined && contract.buy_price !== undefined) {
                total += (Number(contract.bid_price) || 0) - (Number(contract.buy_price) || 0);
            }
        });

        return getRoundedNumber(total, currency);
    }

    getBatchProfit() {
        if (!this.settledBatchContracts.length) {
            const contract = this.data?.contract;
            if (!contract || contract.buy_price === undefined || contract.sell_price === undefined) {
                return 0;
            }
            return getRoundedNumber(Number(contract.sell_price) - Number(contract.buy_price), contract.currency);
        }

        let total = 0;
        let currency = this.tradeOptions?.currency || this.accountInfo?.currency || 'USD';

        this.settledBatchContracts.forEach(contract => {
            if (contract.currency) currency = contract.currency;
            const profit =
                contract.profit !== undefined && contract.profit !== null
                    ? Number(contract.profit)
                    : (Number(contract.sell_price) || 0) - (Number(contract.buy_price) || 0);
            total += profit || 0;
        });

        return getRoundedNumber(total, currency);
    }

    isBatchResult(result) {
        return (this.getBatchProfit() > 0 ? 'win' : 'loss') === result;
    }

    loginAndGetBalance(token) {
        if (this.token === token) {
            return Promise.resolve();
        }
        // for strategies using total runs, GetTotalRuns function is trying to get loginid and it gets called before Proposals calls.
        // the below required loginid to be set in Proposal calls where loginAndGetBalance gets resolved.
        // Earlier this used to happen as soon as we get ticks_history response and by the time GetTotalRuns gets called we have required info.
        this.accountInfo = api_base.account_info;
        this.token = api_base.token;
        return new Promise(resolve => {
            // Try to recover from a situation where API doesn't give us a correct response on
            // "proposal_open_contract" which would make the bot run forever. When there's a "sell"
            // event, wait a couple seconds for the API to give us the correct "proposal_open_contract"
            // response, if there's none after x seconds. Send an explicit request, which _should_
            // solve the issue. This is a backup!
            const subscription = api_base.api.onMessage().subscribe(({ data }) => {
                if (data.msg_type === 'transaction' && data.transaction.action === 'sell') {
                    const sold_contract_id = data.transaction.contract_id;
                    const timeout_id = setTimeout(() => {
                        const active_entry = this.activeContracts.get(sold_contract_id);
                        const contract = active_entry?.contract || this.data.contracts?.[sold_contract_id] || this.data.contract;
                        const is_same_contract = contract?.contract_id === sold_contract_id;
                        const is_open_contract = contract?.status === 'open';
                        if (is_same_contract && is_open_contract) {
                            doUntilDone(() => {
                                api_base.api.send({ proposal_open_contract: 1, contract_id: contract.contract_id });
                            }, ['PriceMoved']);
                        }
                    }, 1500);
                    this.transactionRecoveryTimeouts.set(sold_contract_id, timeout_id);
                }
                resolve();
            });
            api_base.pushSubscription(subscription);
        });
    }

    observe() {
        this.observeOpenContract();
        this.observeBalance();
        this.observeProposals();
    }

    watch(watchName) {
        if (watchName === 'before') {
            return watchBefore(this.store);
        }
        return watchDuring(this.store);
    }

    makeDirectPurchaseDecision() {
        const { has_payout_block, is_basis_payout } = checkBlocksForProposalRequest();
        this.is_proposal_subscription_required = has_payout_block || is_basis_payout;

        if (this.is_proposal_subscription_required) {
            this.makeProposals({ ...this.options, ...this.tradeOptions });
            this.checkProposalReady();
        } else {
            this.store.dispatch(proposalsReady());
        }
    }
}
