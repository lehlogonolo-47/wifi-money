import { localize } from '@deriv-com/translations';
import { getContractTypeOptions } from '../../../shared';
import { excludeOptionFromContextMenu, modifyContextMenu } from '../../../utils';

const populatePurchaseList = (block, event, fieldName) => {
    const trade_definition_block = block.workspace?.getTradeDefinitionBlock?.();
    if (!trade_definition_block) return;

    const trade_type_block = trade_definition_block.getChildByType('trade_definition_tradetype');
    const contract_type_block = trade_definition_block.getChildByType('trade_definition_contracttype');
    if (!trade_type_block || !contract_type_block) return;

    const trade_type = trade_type_block.getFieldValue('TRADETYPE_LIST');
    const contract_type = contract_type_block.getFieldValue('TYPE_LIST');
    const purchase_list = block.getField(fieldName);
    if (!purchase_list) return;

    const selected = purchase_list.getValue();
    purchase_list.updateOptions(getContractTypeOptions(contract_type, trade_type), {
        default_value: selected,
        event_group: event?.group,
        should_pretend_empty: true,
    });
};

const multiPurchaseContextMenu = block => {
    const menu_items = [localize('Enable Block'), localize('Disable Block')];
    excludeOptionFromContextMenu(menu_items);
    modifyContextMenu(menu_items);
};

const pairOnChange = function (event) {
    if (!this.workspace || window.Blockly.derivWorkspace.isFlyoutVisible || this.workspace.isDragging()) return;

    if (
        event.type === window.Blockly.Events.BLOCK_CREATE && event.ids.includes(this.id)
    ) {
        populatePurchaseList(this, event, 'PURCHASE_LIST_A');
        populatePurchaseList(this, event, 'PURCHASE_LIST_B');
    } else if (
        event.type === window.Blockly.Events.BLOCK_CHANGE &&
        (event.name === 'TYPE_LIST' || event.name === 'TRADETYPE_LIST')
    ) {
        populatePurchaseList(this, event, 'PURCHASE_LIST_A');
        populatePurchaseList(this, event, 'PURCHASE_LIST_B');
    }
};

const pairContextMenu = function (menu) {
    const menu_items = [localize('Enable Block'), localize('Disable Block')];
    excludeOptionFromContextMenu(menu, menu_items);
    modifyContextMenu(menu);
};

window.Blockly.Blocks.hedge_purchase = {
    init() { this.jsonInit(this.definition()); },
    definition() { return createPairDefinition(localize('Hedge'), localize('with')); },
    meta() {
        return {
            display_name: localize('Hedge purchase'),
            description: localize('Purchase two opposing contract positions at the same time.'),
            key_words: localize('hedge simultaneous buy'),
        };
    },
    onchange: pairOnChange,
    customContextMenu: pairContextMenu,
    restricted_parents: ['before_purchase'],
};

window.Blockly.Blocks.simultaneous_purchase = {
    init() { this.jsonInit(this.definition()); },
    definition() { return createPairDefinition(localize('Purchase'), localize('and')); },
    meta() {
        return {
            display_name: localize('Simultaneous purchase'),
            description: localize('Purchase two contracts in the same purchase condition.'),
            key_words: localize('simultaneous buy multiple'),
        };
    },
    onchange: pairOnChange,
    customContextMenu: pairContextMenu,
    restricted_parents: ['before_purchase'],
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.hedge_purchase = block => {
    const contractA = block.getFieldValue('PURCHASE_LIST_A');
    const stakeA = block.getFieldValue('STAKE_A');
    const contractB = block.getFieldValue('PURCHASE_LIST_B');
    const stakeB = block.getFieldValue('STAKE_B');
    return `Bot.hedgePurchase('${contractA}', ${Number(stakeA) || 0}, '${contractB}', ${Number(stakeB) || 0});\n`;
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.simultaneous_purchase = block => {
    const contractA = block.getFieldValue('PURCHASE_LIST_A');
    const stakeA = block.getFieldValue('STAKE_A');
    const contractB = block.getFieldValue('PURCHASE_LIST_B');
    const stakeB = block.getFieldValue('STAKE_B');
    return `Bot.hedgePurchase('${contractA}', ${Number(stakeA) || 0}, '${contractB}', ${Number(stakeB) || 0});\n`;
};

window.Blockly.Blocks.simultaneous_purchase_advanced = {
    init() {
        this.jsonInit({
            message0: localize('Purchase contract') + ' %1 ' + localize('stake') + ' %2 ' +
                localize('and contract') + ' %3 ' + localize('stake') + ' %4',
            args0: [
                { type: 'input_value', name: 'CONTRACT_TYPE_A' },
                { type: 'input_value', name: 'STAKE_A' },
                { type: 'input_value', name: 'CONTRACT_TYPE_B' },
                { type: 'input_value', name: 'STAKE_B' },
            ],
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize('Purchase contracts simultaneously using custom contract type and stake values.'),
            category: window.Blockly.Categories.Before_Purchase,
        });
    },
    meta() {
        return {
            display_name: localize('Simultaneous custom purchase'),
            description: localize('Purchase multiple contracts using custom contract and stake values.'),
            key_words: localize('custom simultaneous hedge purchase'),
        };
    },
    customContextMenu: pairContextMenu,
    restricted_parents: ['before_purchase'],
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.simultaneous_purchase_advanced = block => {
    const generator = window.Blockly.JavaScript.javascriptGenerator;
    const contractA = generator.valueToCode(block, 'CONTRACT_TYPE_A', generator.ORDER_NONE) || "''";
    const stakeA = generator.valueToCode(block, 'STAKE_A', generator.ORDER_NONE) || '0';
    const contractB = generator.valueToCode(block, 'CONTRACT_TYPE_B', generator.ORDER_NONE) || "''";
    const stakeB = generator.valueToCode(block, 'STAKE_B', generator.ORDER_NONE) || '0';
    return `Bot.hedgePurchase(${contractA}, ${stakeA}, ${contractB}, ${stakeB});\n`;
};
