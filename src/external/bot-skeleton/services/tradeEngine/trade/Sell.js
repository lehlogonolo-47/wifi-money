import { getLocalizedErrorMessage } from '@/constants/backend-error-messages';
import { LogTypes } from '../../../constants/messages';
import { observer as globalObserver } from '../../../utils/observer';
import { api_base } from '../../api/api-base';
import { contractStatus, log } from '../utils/broadcast';
import { doUntilDone, recoverFromError } from '../utils/helpers';
import { DURING_PURCHASE } from './state/constants';

export default Engine =>
    class Sell extends Engine {
        isSellAtMarketAvailable(contractId) {
            if (contractId) {
                const entry = this.activeContracts.get(contractId);
                if (entry) {
                    return Boolean(!entry.isSold && entry.isSellAvailable && !entry.isExpired);
                }
            }
            if (this.activeContracts.size > 0) {
                return Array.from(this.activeContracts.values()).some(
                    entry => !entry.isSold && entry.isSellAvailable && !entry.isExpired
                );
            }
            return this.contractId && !this.isSold && this.isSellAvailable && !this.isExpired;
        }

        getSellableContractIds() {
            if (this.activeContracts.size > 0) {
                return Array.from(this.activeContracts.values())
                    .filter(entry => !entry.isSold && entry.isSellAvailable && !entry.isExpired)
                    .map(entry => entry.contractId);
            }
            return this.isSellAtMarketAvailable() ? [this.contractId] : [];
        }

        sellContractById(contract_id) {
            let delay_index = 1;

            return new Promise(resolve => {
                const onContractSold = sell_response => {
                    delay_index = 1;

                    if (sell_response) {
                        const { sold_for } = sell_response.sell;
                        log(LogTypes.SELL, { sold_for });
                    }

                    contractStatus('purchase.sold');
                    this.waitForAfter();
                    resolve();
                };

                const sellContractAndGetContractInfo = () => {
                    return doUntilDone(() => api_base.api.send({ sell: contract_id, price: 0 }))
                        .then(sell_response => {
                            return doUntilDone(() =>
                                api_base.api.send({ proposal_open_contract: 1, contract_id })
                            ).then(() => sell_response);
                        })
                        .catch(e => {
                            const error = e.error;
                            if (error.code === 'InvalidOfferings') {
                                // "InvalidOfferings" may occur when user tries to sell the contract too close
                                // to the expiry time. We shouldn't interrupt the bot but instead let the contract
                                // finish.
                                return Promise.resolve();
                            }

                            const sell_error = {
                                name: error.code,
                                message: getLocalizedErrorMessage(error.code, error.details),
                                msg_type: e.msg_type,
                                error: { ...error.error },
                            };

                            if (error.code === 'RateLimit') {
                                return Promise.reject(sell_error);
                            }

                            // For every other error, check whether the contract is not actually already sold.
                            return doUntilDone(() =>
                                api_base.api.send({
                                    proposal_open_contract: 1,
                                    contract_id,
                                })
                            ).then(proposal_open_contract_response => {
                                const { proposal_open_contract } = proposal_open_contract_response;

                                if (!proposal_open_contract.is_sold) {
                                    return Promise.reject(sell_error);
                                }

                                // If the contract is sold at this point it means there was a race condition.
                                // Pretend this sell request was successful and mislead the trade engine into
                                // moving onto the next scope.
                                return Promise.resolve({
                                    sell: {
                                        sold_for: proposal_open_contract.sell_price,
                                    },
                                });
                            });
                        });
                };

                const errors_to_ignore = ['NoOpenPosition', 'InvalidSellContractProposal', 'UnrecognisedRequest'];

                // Restart buy/sell on error is enabled, don't recover from sell error.
                if (!this.options.timeMachineEnabled) {
                    // eslint-disable-next-line no-promise-executor-return
                    return doUntilDone(sellContractAndGetContractInfo, errors_to_ignore)
                        .then(sell_response => onContractSold(sell_response))
                        .catch(error => {
                            resolve(error);
                            return error;
                        });
                }

                // If above checkbox not checked, try to recover from sell error.
                const recoverFn = (error_code, makeDelay) => {
                    return makeDelay().then(() => this.observer.emit('REVERT', 'during'));
                };
                // eslint-disable-next-line no-promise-executor-return
                return recoverFromError(
                    sellContractAndGetContractInfo,
                    recoverFn,
                    errors_to_ignore,
                    delay_index++
                ).then(sell_response => onContractSold(sell_response));
            });
        }

        sellAtMarket(contractId) {
            globalObserver.emit('bot.sell');

            // Prevent calling sell twice
            if (this.store.getState().scope !== DURING_PURCHASE) {
                return Promise.resolve();
            }

            const sellable_ids = this.getSellableContractIds();
            const target_id =
                contractId && sellable_ids.includes(contractId)
                    ? contractId
                    : sellable_ids.includes(this.contractId)
                      ? this.contractId
                      : sellable_ids[0];

            if (!target_id) {
                log(LogTypes.NOT_OFFERED);
                return Promise.resolve();
            }

            return this.sellContractById(target_id);
        }

        sellAllAtMarket() {
            globalObserver.emit('bot.sell');

            if (this.store.getState().scope !== DURING_PURCHASE) {
                return Promise.resolve();
            }

            const sellable_ids = this.getSellableContractIds();
            if (!sellable_ids.length) {
                log(LogTypes.NOT_OFFERED);
                return Promise.resolve();
            }

            return Promise.all(sellable_ids.map(contract_id => this.sellContractById(contract_id)));
        }
    };
