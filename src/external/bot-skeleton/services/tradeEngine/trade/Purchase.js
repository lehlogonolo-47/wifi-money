import { getDecimalPlaces } from '@/components/shared';
import { LogTypes } from '../../../constants/messages';
import { api_base } from '../../api/api-base';
import { contractStatus, info, log } from '../utils/broadcast';
import { doUntilDone, getUUID, recoverFromError, tradeOptionToBuy } from '../utils/helpers';
import { purchaseSuccessful, sell } from './state/actions';
import { BEFORE_PURCHASE } from './state/constants';

let delayIndex = 0;
let purchase_reference;

export default Engine =>
    class Purchase extends Engine {
        buildMergedTradeOptions(trade_overrides = {}) {
            const base_options = { ...this.tradeOptions };
            const overrides = trade_overrides && typeof trade_overrides === 'object' ? trade_overrides : {};
            const merged = { ...base_options };

            if (overrides.amount !== undefined && overrides.amount !== null && !Number.isNaN(Number(overrides.amount))) {
                const raw_amount = Number(overrides.amount);
                if (raw_amount > 0) {
                    const decimal_places = getDecimalPlaces(merged.currency || 'USD');
                    merged.amount = Number(raw_amount.toFixed(decimal_places));
                }
            }

            ['duration', 'duration_unit', 'prediction', 'barrierOffset', 'secondBarrierOffset', 'basis'].forEach(key => {
                if (overrides[key] !== undefined && overrides[key] !== null && overrides[key] !== '') {
                    merged[key] = overrides[key];
                }
            });

            return merged;
        }

        hasCustomTradeOverrides(merged, base) {
            return ['amount', 'duration', 'duration_unit', 'prediction', 'barrierOffset', 'secondBarrierOffset', 'basis'].some(
                key => merged[key] !== base[key]
            );
        }

        executePurchase(contract_type, trade_overrides = {}, { isBatch = false } = {}) {
            // Prevent calling purchase outside BEFORE_PURCHASE
            if (this.store.getState().scope !== BEFORE_PURCHASE) {
                return Promise.resolve();
            }

            if (!contract_type || contract_type === 'na') {
                return Promise.resolve();
            }

            const merged_trade_options = this.buildMergedTradeOptions(trade_overrides);
            const has_overrides = this.hasCustomTradeOverrides(merged_trade_options, this.tradeOptions || {});

            const onSuccess = response => {
                // Don't unnecessarily send a forget request for a purchased contract.
                const { buy } = response;

                const next_active_count = this.activeContracts.has(buy.contract_id)
                    ? this.activeContracts.size
                    : this.activeContracts.size + 1;

                contractStatus({
                    id: 'contract.purchase_received',
                    data: buy.transaction_id,
                    buy,
                    active_contracts_count: next_active_count,
                });

                this.activeContracts.set(buy.contract_id, {
                    contractId: buy.contract_id,
                    contractType: contract_type,
                    buyPrice: Number(buy.buy_price),
                    isSold: false,
                    isSellAvailable: false,
                    isExpired: false,
                    hasEntryTick: false,
                    processedSold: false,
                    contract: null,
                });
                this.contractId = buy.contract_id;
                this.isSold = false;
                this.batchPurchasedCount += 1;

                if (!isBatch) {
                    this.store.dispatch(purchaseSuccessful());

                    if (this.is_proposal_subscription_required) {
                        this.renewProposalsOnPurchase();
                    }
                }

                delayIndex = 0;
                log(LogTypes.PURCHASE, { transaction_id: buy.transaction_id });
                info({
                    accountID: this.accountInfo.loginid,
                    totalRuns: this.updateAndReturnTotalRuns(),
                    transaction_ids: { buy: buy.transaction_id },
                    contract_type,
                    buy_price: buy.buy_price,
                });
            };

            if (this.is_proposal_subscription_required && !has_overrides) {
                const { id, askPrice } = this.selectProposal(contract_type);

                const action = () => api_base.api.send({ buy: id, price: askPrice });

                this.isSold = false;

                contractStatus({
                    id: 'contract.purchase_sent',
                    data: askPrice,
                });

                if (!this.options.timeMachineEnabled) {
                    return doUntilDone(action).then(onSuccess);
                }

                return recoverFromError(
                    action,
                    (errorCode, makeDelay) => {
                        // if disconnected no need to resubscription (handled by live-api)
                        if (errorCode !== 'DisconnectError') {
                            this.renewProposalsOnPurchase();
                        } else {
                            this.clearProposals();
                        }

                        const unsubscribe = this.store.subscribe(() => {
                            const { scope, proposalsReady } = this.store.getState();
                            if (scope === BEFORE_PURCHASE && proposalsReady) {
                                makeDelay().then(() => this.observer.emit('REVERT', 'before'));
                                unsubscribe();
                            }
                        });
                    },
                    ['PriceMoved', 'InvalidContractProposal'],
                    delayIndex++
                ).then(onSuccess);
            }

            const trade_option = tradeOptionToBuy(contract_type, merged_trade_options);
            const action = () => api_base.api.send(trade_option);

            this.isSold = false;

            contractStatus({
                id: 'contract.purchase_sent',
                data: merged_trade_options.amount,
            });

            if (!this.options.timeMachineEnabled) {
                return doUntilDone(action).then(onSuccess);
            }

            return recoverFromError(
                action,
                (errorCode, makeDelay) => {
                    if (errorCode === 'DisconnectError') {
                        this.clearProposals();
                    }
                    const unsubscribe = this.store.subscribe(() => {
                        const { scope } = this.store.getState();
                        if (scope === BEFORE_PURCHASE) {
                            makeDelay().then(() => this.observer.emit('REVERT', 'before'));
                            unsubscribe();
                        }
                    });
                },
                ['PriceMoved', 'InvalidContractProposal'],
                delayIndex++
            ).then(onSuccess);
        }

        purchase(contract_type, trade_overrides = {}) {
            return this.executePurchase(contract_type, trade_overrides, { isBatch: false });
        }

        simultaneousPurchase(contract_type, stake_override, options = {}) {
            const trade_overrides = {
                ...(options && typeof options === 'object' ? options : {}),
            };
            if (stake_override !== undefined && stake_override !== null && Number(stake_override) > 0) {
                trade_overrides.amount = Number(stake_override);
            }
            return this.executePurchase(contract_type, trade_overrides, { isBatch: true });
        }

        hedgePurchase(contract_type_a, stake_a, contract_type_b, stake_b, options = {}) {
            if (this.store.getState().scope !== BEFORE_PURCHASE) {
                return Promise.resolve();
            }

            const legs = [];
            if (contract_type_a && contract_type_a !== 'na') {
                legs.push(this.simultaneousPurchase(contract_type_a, stake_a, options?.legA));
            }
            if (contract_type_b && contract_type_b !== 'na') {
                legs.push(this.simultaneousPurchase(contract_type_b, stake_b, options?.legB));
            }

            if (!legs.length) {
                return Promise.resolve();
            }

            return Promise.all(legs);
        }

        commitPurchases() {
            if (this.store.getState().scope !== BEFORE_PURCHASE || this.batchPurchasedCount === 0) {
                return;
            }

            this.store.dispatch(purchaseSuccessful());

            if (this.activeContracts.size === 0) {
                this.isSold = true;
                this.store.dispatch(sell());
            }

            this.batchPurchasedCount = 0;

            if (this.is_proposal_subscription_required) {
                this.renewProposalsOnPurchase();
            }
        }

        getPurchaseReference = () => purchase_reference;
        regeneratePurchaseReference = () => {
            purchase_reference = getUUID();
        };
    };
