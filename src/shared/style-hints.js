/**
 * Keeps high-level layout and text size that only CSS expresses.
 *
 * The content script records computed-style hints on the captured clone
 * (annotateComputedStyleHints in contentScript.js):
 *   data-ms-grid  number of computed grid columns
 *   data-ms-d     "b" = an inline tag rendered as a block
 *   data-ms-sz    font size / body font size (>= 1.25, where it changes)
 *   data-ms-w     "7" = becomes bold here, "4" = stops being bold here
 *
 * This module uses them on the offscreen side:
 *   - protectHintedParagraphs(document) runs BEFORE Readability so its
 *     div-to-paragraph rewrite does not drop the hints;
 *   - applyStyleHints(html) runs on the article AFTER Readability:
 *       1. card grids become tables (one table per visual row of cards)
 *       2. inline tags rendered as blocks become blocks
 *       3. large bold text becomes bold (a sentence) or a heading (a short line)
 *   - stripHintAttributes(html) removes the hints from the final HTML.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(root);
    return;
  }

  root.markSnipStyleHints = factory(root);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  const HINT_ATTRIBUTE_PATTERN = /\sdata-ms-[a-z]+=(?:"[^"]*"|'[^']*'|[^\s>]+)/g;
  const HEADING_TAGS = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6']);
  const NATIVE_BOLD_TAGS = new Set(['B', 'STRONG', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TH']);
  const BLOCK_TAGS = new Set([
    'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DD', 'DETAILS', 'DIV', 'DL', 'DT', 'FIELDSET',
    'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER',
    'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION', 'TABLE', 'UL', 'TR', 'TD', 'TH',
    'TBODY', 'THEAD', 'TFOOT'
  ]);
  // Inline tags that carry meaning in Markdown: wrapped in a <div>, never renamed.
  const MEANINGFUL_INLINE_TAGS = new Set(['A', 'B', 'STRONG', 'EM', 'I', 'CODE', 'MARK', 'S', 'DEL', 'SUB', 'SUP', 'KBD', 'Q']);
  // Code and math keep their own formatting; their renderers use blocks and sizes freely.
  const OWN_FORMATTING_SELECTOR = [
    'pre', 'code', 'kbd', 'samp', 'math', 'svg', 'script',
    '.katex', '.katex-display', '.MathJax', '.MathJax_Display', '.MathJax_Preview',
    'mjx-container', '.mwe-math-element', '[data-mathml]'
  ].join(', ');
  // Anything block-level stops a <div> from being a paragraph.
  const PARAGRAPH_BLOCKERS_SELECTOR = [
    'address', 'article', 'aside', 'blockquote', 'details', 'dd', 'div', 'dl', 'dt', 'fieldset',
    'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr',
    'img', 'li', 'main', 'nav', 'ol', 'p', 'picture', 'pre', 'section', 'table', 'ul', 'video',
    'iframe', 'svg', 'math'
  ].join(', ');
  const CARD_PART_DISALLOWED = 'table, ul, ol, dl, h1, h2, h3, h4, h5, h6, pre, blockquote, img, picture, video, iframe';
  const MAX_CARD_PART_TEXT = 160;
  const MAX_PROMINENT_TEXT = 300;
  const SENTENCE_END_PATTERN = /[。！？.!?」』"”]$/;
  const CJK_PATTERN = /[぀-ヿ㐀-鿿가-힯]/;
  const NUMERIC_PATTERN = /^[\s\d$€£¥₩%.,:+\-–—~/()万千亿百kKmMbB]+$/;

  function text(node) {
    return String(node?.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function closest(element, predicate, stopAt) {
    let current = element;
    while (current && current !== stopAt) {
      if (predicate(current)) {
        return current;
      }
      current = current.parentElement;
    }
    return null;
  }

  function renameElement(element, tagName) {
    const replacement = element.ownerDocument.createElement(tagName);
    Array.from(element.attributes).forEach(attribute => replacement.setAttribute(attribute.name, attribute.value));
    while (element.firstChild) {
      replacement.appendChild(element.firstChild);
    }
    element.replaceWith(replacement);
    return replacement;
  }

  function isBlockElement(element) {
    return BLOCK_TAGS.has(element.tagName) || element.getAttribute?.('data-ms-d') === 'b';
  }

  function hasBlockDescendant(element) {
    return Array.from(element.querySelectorAll('*')).some(isBlockElement);
  }

  function isEffectivelyBold(element, stopAt) {
    let current = element;
    while (current && current !== stopAt) {
      const weight = current.getAttribute?.('data-ms-w');
      if (weight === '7') {
        return true;
      }
      if (weight === '4') {
        return false;
      }
      if (NATIVE_BOLD_TAGS.has(current.tagName)) {
        return true;
      }
      current = current.parentElement;
    }
    return false;
  }

  function createDocument(doc) {
    const base = doc || root.document;
    return base?.implementation?.createHTMLDocument ? base.implementation.createHTMLDocument('') : null;
  }

  /**
   * Before Readability: it replaces an inline-only <div> with a bare <p>, dropping
   * the div's attributes (e.g. a grid of <span> cards loses data-ms-grid).
   * Retagging such hinted divs as <p> first is the same change, but keeps the
   * hints. Block-hinted spans inside are still valid paragraph content;
   * blockifyInlineElements turns the <p> back into a <div> when needed.
   */
  function protectHintedParagraphs(document) {
    let count = 0;
    Array.from(document?.body?.querySelectorAll?.('div') || []).forEach(div => {
      const hinted = Array.from(div.attributes).some(attribute => attribute.name.startsWith('data-ms-'));
      if (!hinted || div.querySelector(PARAGRAPH_BLOCKERS_SELECTOR) || !text(div)) {
        return;
      }
      renameElement(div, 'p');
      count += 1;
    });
    return count;
  }

  // Guard: code and math are never touched.
  function clearHintsInOwnFormatting(body) {
    body.querySelectorAll(OWN_FORMATTING_SELECTOR).forEach(container => {
      [container, ...Array.from(container.querySelectorAll('*'))].forEach(element => {
        Array.from(element.attributes).forEach(attribute => {
          if (attribute.name.startsWith('data-ms-')) {
            element.removeAttribute(attribute.name);
          }
        });
      });
    });
  }

  // 1. Card grids -> tables.

  function meaningfulChildren(element) {
    return Array.from(element.childNodes).filter(node => text(node) !== '' && (node.nodeType === 1 || node.nodeType === 3));
  }

  function cardParts(card) {
    let current = card;
    for (let depth = 0; depth < 2; depth += 1) {
      const children = meaningfulChildren(current);
      if (children.length === 1 && children[0].nodeType === 1 && meaningfulChildren(children[0]).length > 1) {
        current = children[0];
        continue;
      }
      return children;
    }
    return meaningfulChildren(current);
  }

  // A <dl> of tiles can arrive as bare dt/dd siblings: Readability retags each tile
  // <div> as <p>, and re-parsing closes that <p> before the <dt>.
  function definitionPairs(list) {
    const pairs = [];
    let current = null;
    Array.from(list.querySelectorAll(':scope > dt, :scope > dd, :scope > div > dt, :scope > div > dd, :scope > p > dt, :scope > p > dd')).forEach(item => {
      if (item.tagName === 'DT') {
        current = [item];
        pairs.push(current);
      } else if (current && current.length === 1) {
        current.push(item);
      }
    });
    return pairs.length >= 2 && pairs.every(pair => pair.length === 2) ? pairs : null;
  }

  function readCards(container) {
    if (container.tagName === 'DL') {
      return definitionPairs(container);
    }
    const cards = Array.from(container.children).filter(child => text(child) !== '');
    if (cards.length < 2) {
      return null;
    }
    const partLists = cards.map(cardParts);
    const partCount = partLists[0].length;
    if (partCount < 2 || partCount > 3) {
      return null;
    }
    const simple = parts => parts.every(part => (
      text(part).length <= MAX_CARD_PART_TEXT &&
      (part.nodeType !== 1 || (!part.matches(CARD_PART_DISALLOWED) && !part.querySelector(CARD_PART_DISALLOWED)))
    ));
    return partLists.every(parts => parts.length === partCount && simple(parts)) ? partLists : null;
  }

  function appendPart(doc, cell, part) {
    if (part.nodeType === 3) {
      cell.appendChild(doc.createTextNode(text(part)));
      return;
    }
    part.removeAttribute('data-ms-d');
    if (/^(DIV|P|SPAN|DT|DD|SECTION)$/.test(part.tagName)) {
      while (part.firstChild) {
        cell.appendChild(part.firstChild);
      }
    } else {
      cell.appendChild(part);
    }
  }

  function buildTable(doc, rowOfCards) {
    const table = doc.createElement('table');
    const thead = doc.createElement('thead');
    const tbody = doc.createElement('tbody');
    const headerRow = doc.createElement('tr');
    rowOfCards.forEach(parts => {
      const th = doc.createElement('th');
      appendPart(doc, th, parts[0]);
      headerRow.appendChild(th);
    });
    thead.appendChild(headerRow);
    for (let index = 1; index < rowOfCards[0].length; index += 1) {
      const tr = doc.createElement('tr');
      rowOfCards.forEach(parts => {
        const td = doc.createElement('td');
        appendPart(doc, td, parts[index]);
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    }
    table.appendChild(thead);
    table.appendChild(tbody);
    return table;
  }

  function convertGridsToTables(body) {
    body.querySelectorAll('[data-ms-grid]').forEach(container => {
      if (!container.isConnected || container.closest('table')) {
        return;
      }
      const columns = parseInt(container.getAttribute('data-ms-grid'), 10) || 0;
      if (columns < 2) {
        return;
      }
      const partLists = readCards(container);
      if (!partLists) {
        return;
      }
      const doc = container.ownerDocument;
      const fragment = doc.createDocumentFragment();
      for (let start = 0; start < partLists.length; start += columns) {
        fragment.appendChild(buildTable(doc, partLists.slice(start, start + columns)));
      }
      container.replaceWith(fragment);
    });
  }

  // 2. Inline tags rendered as blocks -> blocks.
  function blockifyInlineElements(body) {
    body.querySelectorAll('[data-ms-d="b"]').forEach(element => {
      if (!element.isConnected || BLOCK_TAGS.has(element.tagName)) {
        return;
      }
      // Guard: a heading is one line, and a Markdown link cannot hold a paragraph break.
      if (closest(element.parentElement, node => HEADING_TAGS.has(node.tagName) || node.tagName === 'A', body)) {
        element.removeAttribute('data-ms-d');
        return;
      }
      // Guard: a block inside <p> does not survive re-parsing, so the <p> becomes a <div>.
      const paragraph = closest(element.parentElement, node => node.tagName === 'P', body);
      if (paragraph) {
        renameElement(paragraph, 'div');
      }
      if (MEANINGFUL_INLINE_TAGS.has(element.tagName)) {
        const wrapper = element.ownerDocument.createElement('div');
        element.replaceWith(wrapper);
        wrapper.appendChild(element);
        element.removeAttribute('data-ms-d');
      } else {
        renameElement(element, 'div');
      }
    });
  }

  // 3. Large bold text -> bold sentence or heading.
  function isSentence(value) {
    if (SENTENCE_END_PATTERN.test(value)) {
      return true;
    }
    return CJK_PATTERN.test(value) ? value.length > 40 : value.length > 80;
  }

  function promoteLargeBoldText(body) {
    body.querySelectorAll('[data-ms-sz]').forEach(element => {
      const size = parseFloat(element.getAttribute('data-ms-sz')) || 0;
      if (!element.isConnected || size < 1.25 || HEADING_TAGS.has(element.tagName) || !isBlockElement(element)) {
        return;
      }
      if (!isEffectivelyBold(element, body) || hasBlockDescendant(element)) {
        return;
      }
      if (closest(element.parentElement, node => HEADING_TAGS.has(node.tagName), body)) {
        return;
      }
      const value = text(element);
      if (!value || value.length > MAX_PROMINENT_TEXT) {
        return;
      }

      if (isSentence(value)) {
        const alreadyBold = element.children.length === 1 && /^(B|STRONG)$/.test(element.firstElementChild.tagName) &&
          text(element.firstElementChild) === value;
        if (!alreadyBold) {
          const strong = element.ownerDocument.createElement('strong');
          while (element.firstChild) {
            strong.appendChild(element.firstChild);
          }
          element.appendChild(strong);
        }
        return;
      }

      // Guard: numbers, and anything inside a grid, table or list, are not headings.
      const insideGroup = closest(element.parentElement, node => (
        node.hasAttribute?.('data-ms-grid') || /^(TABLE|LI|DL)$/.test(node.tagName)
      ), body);
      if (NUMERIC_PATTERN.test(value) || insideGroup || value.length < 2) {
        return;
      }
      const level = size >= 1.6 ? 2 : size >= 1.35 ? 3 : 4;
      renameElement(element, `h${level}`);
    });
  }

  /**
   * @param {string} html - article HTML carrying data-ms-* hints
   * @param {{ document?: Document }} [options]
   * @returns {string|null} new HTML, or null when nothing changed
   */
  function applyStyleHints(html, options = {}) {
    if (!html || !/data-ms-/.test(html)) {
      return null;
    }
    const doc = createDocument(options.document);
    if (!doc) {
      return null;
    }
    doc.body.innerHTML = html;
    const body = doc.body;
    const before = body.innerHTML;

    clearHintsInOwnFormatting(body);
    convertGridsToTables(body);
    promoteLargeBoldText(body);
    blockifyInlineElements(body);

    const after = body.innerHTML;
    return after === before ? null : after;
  }

  function stripHintAttributes(html) {
    return String(html || '').replace(HINT_ATTRIBUTE_PATTERN, '');
  }

  return {
    applyStyleHints,
    protectHintedParagraphs,
    stripHintAttributes
  };
});
