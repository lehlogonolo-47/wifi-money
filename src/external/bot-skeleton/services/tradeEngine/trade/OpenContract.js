import { getRoundedNumber } from '@/components/shared';
import { api_base } from '../../api/api-base';
import { contract as broadcastContract, contractStatus } from '../utils/broadcast';
import { openContractReceived, sell } from './state/actions';

export default Engine =>
    class OpenContract extends Engine {
        observeOpenContract() {
            if (!api_base.api) return;
            const subscription = api_base.api.onMessage().subscribe(({ data }) => {
                if (data.msg_type === 'proposal_open_contract') {
                    const contract = data.proposal_open_contract;

                    if (!contract || !this.expectedContractId(contract?.contract_id)) {
                        return;
                    }

                    const contract_id = contract.contract_id;
                    const entry = this.activeContracts.get(contract_id);
                    if (entry?.processedSold) {
                        return;
                    }

                    this.data.contracts[contract_id] = contract;
                    this.data.contract = contract;
                    this.setContractFlags(contract);

                    if (Boolean(contract.is_sold)) {
                        if (entry) {
                            entry.processedSold = true;
                            entry.isSold = true;
                            entry.isSellAvailable = false;
                            entry.contract = contract;
                        }
                        this.activeContracts.delete(contract_id);
                        this.settledBatchContracts.push(contract);

                        const recovery_timeout = this.transactionRecoveryTimeouts.get(contract_id);
                        if (recovery_timeout) {
                            clearTimeout(recovery_timeout);
                            this.transactionRecoveryTimeouts.delete(contract_id);
                        }

                        const remaining_count = this.activeContracts.size;
                        broadcastContract({
                            accountID: api_base.account_info.loginid,
                            active_contracts_count: remaining_count,
                            ...contract,
                        });

                        this.updateTotals(contract);
                        contractStatus({
                            id: 'contract.sold',
                            data: contract.transaction_ids.sell,
                            contract,
                            active_contracts_count: remaining_count,
                        });

                        const next_contract_id = remaining_count > 0 ? this.activeContracts.keys().next().value : '';
                        this.contractId = next_contract_id || '';
                        this.syncAggregateContractFlags();

                        if (remaining_count === 0) {
                            this.isSold = true;
                            if (this.afterPromise) {
                                this.afterPromise();
                            }
                            this.store.dispatch(sell());
                        } else {
                            this.isSold = false;
                            this.store.dispatch(openContractReceived());
                        }
                    } else {
                        broadcastContract({
                            accountID: api_base.account_info.loginid,
                            active_contracts_count: this.activeContracts.size,
                            ...contract,
                        });
                        this.isSold = false;
                        this.store.dispatch(openContractReceived());
                    }
                }
            });
            api_base.pushSubscription(subscription);
        }

        waitForAfter() {
            return new Promise(resolve => {
                this.afterPromise = resolve;
            });
        }

        setContractFlags(contract) {
            const { is_expired, is_valid_to_sell, is_sold, entry_tick, contract_id } = contract;

            const is_sold_bool = Boolean(is_sold);
            const is_sell_available_bool = !is_sold_bool && Boolean(is_valid_to_sell);
            const is_expired_bool = Boolean(is_expired);
            const has_entry_tick_bool = Boolean(entry_tick);

            const entry = contract_id ? this.activeContracts.get(contract_id) : null;
            if (entry) {
                entry.contract = contract;
                entry.isSold = is_sold_bool;
                entry.isSellAvailable = is_sell_available_bool;
                entry.isExpired = is_expired_bool;
                entry.hasEntryTick = has_entry_tick_bool;
                this.syncAggregateContractFlags();
            } else {
                this.isSold = is_sold_bool;
                this.isSellAvailable = is_sell_available_bool;
                this.isExpired = is_expired_bool;
                this.hasEntryTick = has_entry_tick_bool;
            }
        }

        syncAggregateContractFlags() {
            if (this.activeContracts.size === 0) {
                this.isSellAvailable = false;
                return;
            }

            const entries = Array.from(this.activeContracts.values());
            this.isSold = entries.every(entry => entry.isSold);
            this.isSellAvailable = entries.some(entry => !entry.isSold && entry.isSellAvailable && !entry.isExpired);
            this.isExpired = entries.every(entry => entry.isExpired);
            this.hasEntryTick = entries.some(entry => entry.hasEntryTick);
        }

        expectedContractId(contractId) {
            return Boolean(
                contractId && (this.activeContracts.has(contractId) || (this.contractId && contractId === this.contractId))
            );
        }

        getSellPrice() {
            const { bid_price: bidPrice, buy_price: buyPrice, currency } = this.data.contract;
            return getRoundedNumber(Number(bidPrice) - Number(buyPrice), currency);
        }
    };
