import { observer as globalObserver } from '../utils/observer';

const customBlocksRegistry = new Map();

/**
 * Registers a custom Blockly block and its JavaScript generator, making it
 * available to XML import/export, workspace validation, and the toolbox.
 *
 * @param {Object} options
 * @param {string} options.type - Unique Blockly block type identifier
 * @param {Object|Function} options.block - Blockly block definition object
 * @param {Function} options.generator - Blockly JavaScript generator function
 * @param {string} [options.category='custom_blocks'] - Toolbox category ID
 * @param {string} [options.toolboxXml] - Optional XML string for the toolbox flyout
 * @param {boolean} [options.isPurchaseBlock=false] - Whether this block satisfies mandatory purchase validation
 * @param {boolean} [options.isIndependent=false] - Whether this block can sit at workspace root without being disabled
 * @returns {Object} The registered entry metadata
 */
export const registerCustomBlock = ({
    type,
    block,
    generator,
    category = 'custom_blocks',
    toolboxXml,
    isPurchaseBlock = false,
    isIndependent = false,
}) => {
    if (!type || typeof type !== 'string') {
        throw new Error('registerCustomBlock requires a valid string "type".');
    }

    const b = typeof window !== 'undefined' ? window.Blockly : undefined;

    if (b?.Blocks && block) {
        b.Blocks[type] = block;
    }

    if (typeof generator === 'function' && b?.JavaScript) {
        if (b.JavaScript.javascriptGenerator?.forBlock) {
            b.JavaScript.javascriptGenerator.forBlock[type] = generator;
        } else if (b.JavaScript[type] === undefined) {
            b.JavaScript[type] = generator;
        }
    }

    const entry = {
        type,
        category,
        toolboxXml: toolboxXml || `<block type="${type}"></block>`,
        isPurchaseBlock: Boolean(isPurchaseBlock),
        isIndependent: Boolean(isIndependent),
    };

    customBlocksRegistry.set(type, entry);
    globalObserver.emit('bot.custom_blocks_updated', entry);
    return entry;
};

/**
 * Unregisters a previously registered custom block.
 *
 * @param {string} type
 */
export const unregisterCustomBlock = type => {
    if (!customBlocksRegistry.has(type)) return false;

    customBlocksRegistry.delete(type);
    if (window.Blockly?.Blocks?.[type]) {
        delete window.Blockly.Blocks[type];
    }
    if (window.Blockly?.JavaScript?.javascriptGenerator?.forBlock?.[type]) {
        delete window.Blockly.JavaScript.javascriptGenerator.forBlock[type];
    }

    globalObserver.emit('bot.custom_blocks_updated', { type, removed: true });
    return true;
};

/**
 * Returns all registered custom block entries, optionally filtered by category.
 *
 * @param {string} [category]
 * @returns {Array<Object>}
 */
export const getCustomBlocks = category => {
    const entries = Array.from(customBlocksRegistry.values());
    return category ? entries.filter(entry => entry.category === category) : entries;
};

/**
 * Returns DOM nodes for custom blocks in a given category (default: all non-builtin custom blocks).
 *
 * @param {string} [category='custom_blocks']
 * @returns {Element[]}
 */
export const getCustomToolboxBlocks = (category = 'custom_blocks') => {
    const entries = getCustomBlocks(category);
    if (!entries.length || !window.Blockly?.utils?.xml?.textToDom) {
        return [];
    }

    return entries
        .map(entry => {
            try {
                const doc = window.Blockly.utils.xml.textToDom(`<xml>${entry.toolboxXml}</xml>`);
                return doc.firstElementChild;
            } catch (e) {
                console.warn(`Invalid toolboxXml for custom block "${entry.type}":`, e);
                return null;
            }
        })
        .filter(Boolean);
};

/**
 * Returns all block types that count as purchase blocks (built-in + custom).
 *
 * @returns {string[]}
 */
export const getCustomPurchaseBlockTypes = () => {
    return Array.from(customBlocksRegistry.values())
        .filter(entry => entry.isPurchaseBlock)
        .map(entry => entry.type);
};

/**
 * Checks whether a block type is registered as a custom purchase block.
 *
 * @param {string} type
 * @returns {boolean}
 */
export const isCustomPurchaseBlock = type => {
    return Boolean(customBlocksRegistry.get(type)?.isPurchaseBlock);
};

/**
 * Checks whether a block type is registered as a custom independent root block.
 *
 * @param {string} type
 * @returns {boolean}
 */
export const isCustomIndependentBlock = type => {
    return Boolean(customBlocksRegistry.get(type)?.isIndependent);
};

if (typeof window !== 'undefined') {
    window.DBotCustomBlocks = {
        registerCustomBlock,
        unregisterCustomBlock,
        getCustomBlocks,
        getCustomToolboxBlocks,
        getCustomPurchaseBlockTypes,
        isCustomPurchaseBlock,
        isCustomIndependentBlock,
    };
}
