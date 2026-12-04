import { observer as globalObserver } from '../../../utils/observer';
import { createDetails } from '../utils/helpers';

const getBotInterface = tradeEngine => {
    const getDetail = i => createDetails(tradeEngine.data.contract)[i];

    return {
        init: (...args) => tradeEngine.init(...args),
        start: (...args) => tradeEngine.start(...args),
        stop: (...args) => tradeEngine.stop(...args),
        purchase: (contract_type, overrides) => tradeEngine.purchase(contract_type, overrides),
        simultaneousPurchase: (contract_type, stake, options) =>
            tradeEngine.simultaneousPurchase(contract_type, stake, options),
        hedgePurchase: (contract_type_a, stake_a, contract_type_b, stake_b, options) =>
            tradeEngine.hedgePurchase(contract_type_a, stake_a, contract_type_b, stake_b, options),
        commitPurchases: () => tradeEngine.commitPurchases(),
        getAskPrice: contract_type => Number(getProposal(contract_type, tradeEngine).ask_price),
        getPayout: contract_type => Number(getProposal(contract_type, tradeEngine).payout),
        getPurchaseReference: () => tradeEngine.getPurchaseReference(),
        isSellAvailable: () => tradeEngine.isSellAtMarketAvailable(),
        sellAtMarket: contractId => tradeEngine.sellAtMarket(contractId),
        sellAllAtMarket: () => tradeEngine.sellAllAtMarket(),
        getSellPrice: () => getSellPrice(tradeEngine),
        getActiveContractsCount: () => tradeEngine.getActiveContractsCount(),
        getOpenContractsProfit: () => tradeEngine.getOpenContractsProfit(),
        getBatchProfit: () => tradeEngine.getBatchProfit(),
        isBatchResult: result => tradeEngine.isBatchResult(result),
        isResult: result => getDetail(10) === result,
        isTradeAgain: result => globalObserver.emit('bot.trade_again', result),
        readDetails: i => getDetail(i - 1),
    };
};

const getProposal = (contract_type, tradeEngine) => {
    return tradeEngine.data.proposals.find(
        proposal =>
            proposal.contract_type === contract_type &&
            proposal.purchase_reference === tradeEngine.getPurchaseReference()
    );
};

const getSellPrice = tradeEngine => {
    return tradeEngine.getSellPrice();
};

export default getBotInterface;
