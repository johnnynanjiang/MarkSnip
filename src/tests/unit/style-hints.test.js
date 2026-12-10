const { applyStyleHints, protectHintedParagraphs, stripHintAttributes } = require('../../shared/style-hints');

function apply(html) {
  const result = applyStyleHints(html, { document });
  return stripHintAttributes(result === null ? html : result).replace(/\s+/g, ' ').trim();
}

const card = (label, value, note) => `<div><span>${label}</span><b data-ms-d="b">${value}</b><span>${note}</span></div>`;

describe('style hints: grids to tables', () => {
  test('a 6-column card grid becomes one table, first part in the header', () => {
    const cards = ['A', 'B', 'C', 'D', 'E', 'F'].map((label, i) => card(label, `${i}万`, `note ${i}`)).join('');
    const html = apply(`<div data-ms-grid="6">${cards}</div>`);
    expect(html.match(/<table>/g)).toHaveLength(1);
    expect(html).toContain('<thead><tr><th>A</th><th>B</th>');
    expect(html).toContain('<tr><td><b>0万</b></td><td><b>1万</b></td>');
    expect(html).toContain('<tr><td>note 0</td>');
  });

  test('cards wrap into one table per visual row', () => {
    const cards = ['A', 'B', 'C', 'D'].map(label => card(label, '1', 'n')).join('');
    expect(apply(`<div data-ms-grid="2">${cards}</div>`).match(/<table>/g)).toHaveLength(2);
  });

  test('a dl of tiles becomes tables, including bare dt/dd siblings', () => {
    const tiles = [['能学什么', 'a'], ['能不能持续', 'b'], ['怎么收钱', 'c'], ['谁做的', 'd']];
    const wrapped = apply(`<dl data-ms-grid="2">${tiles.map(([t, v]) => `<div><dt>${t}</dt><dd>${v}</dd></div>`).join('')}</dl>`);
    expect(wrapped.match(/<table>/g)).toHaveLength(2);
    expect(wrapped).toContain('<th>能学什么</th><th>能不能持续</th>');
    const bare = apply(`<dl data-ms-grid="2">${tiles.map(([t, v]) => `<dt>${t}</dt><dd>${v}</dd>`).join('')}</dl>`);
    expect(bare).toContain('<td>c</td><td>d</td>');
  });

  test('one-column grids, uneven cards and complex cards are left alone', () => {
    expect(apply(`<div data-ms-grid="1">${card('A', '1', 'n')}${card('B', '2', 'n')}</div>`)).not.toContain('<table');
    expect(applyStyleHints(`<div data-ms-grid="2">${card('A', '1', 'n')}<div><span>B</span><span>2</span></div></div>`, { document })).not.toContain('<table');
    const withList = '<div data-ms-grid="2"><div><span>A</span><ul><li>x</li></ul></div><div><span>B</span><ul><li>y</li></ul></div></div>';
    expect(apply(withList)).not.toContain('<table');
  });
});

describe('style hints: blocks', () => {
  test('inline tags rendered as blocks become blocks, keeping meaningful tags', () => {
    expect(apply('<div><b data-ms-d="b">Label</b>Text</div>')).toBe('<div><div><b>Label</b></div>Text</div>');
    expect(apply('<div><span data-ms-d="b">One</span><span data-ms-d="b">Two</span></div>')).toBe('<div><div>One</div><div>Two</div></div>');
  });

  test('a block inside <p> turns the <p> into a <div> so it survives re-parsing', () => {
    expect(apply('<p><span data-ms-d="b">One</span><span data-ms-d="b">Two</span></p>')).toBe('<div><div>One</div><div>Two</div></div>');
  });

  test('no blocks inside headings or links', () => {
    expect(apply('<h2><span data-ms-d="b">01</span>Title</h2>')).toBe('<h2><span>01</span>Title</h2>');
    expect(apply('<p><a href="#r"><span data-ms-d="b">Jump up to:</span> 1</a></p>')).toBe('<p><a href="#r"><span>Jump up to:</span> 1</a></p>');
  });
});

describe('style hints: text size', () => {
  test('a large bold sentence becomes bold', () => {
    expect(apply('<p data-ms-w="7" data-ms-sz="1.47">9 月下旬起在 Meta 投数百条短视频。</p>'))
      .toBe('<p><strong>9 月下旬起在 Meta 投数百条短视频。</strong></p>');
  });

  test('a large bold short line becomes a heading by size', () => {
    expect(apply('<div data-ms-w="7" data-ms-sz="1.7">Overview</div>')).toBe('<h2>Overview</h2>');
    expect(apply('<div data-ms-w="7" data-ms-sz="1.4">Details</div>')).toBe('<h3>Details</h3>');
    expect(apply('<div data-ms-w="7" data-ms-sz="1.3">Notes</div>')).toBe('<h4>Notes</h4>');
  });

  test('large text that is not bold, numbers, and grid content are not promoted', () => {
    expect(apply('<div data-ms-sz="1.7">Big but regular</div>')).toBe('<div>Big but regular</div>');
    expect(apply('<div data-ms-w="7" data-ms-sz="1.4">$3.9万</div>')).toBe('<div>$3.9万</div>');
    expect(apply('<div data-ms-grid="3"><div><div data-ms-w="7" data-ms-sz="1.4">168 天</div></div></div>')).not.toContain('<h');
  });
});

describe('style hints: guards and plumbing', () => {
  test('hints on or inside code and math are ignored', () => {
    expect(apply('<p>Use <code data-ms-d="b" data-ms-w="7" data-ms-sz="1.5">--json</code> now</p>')).toBe('<p>Use <code>--json</code> now</p>');
    expect(apply('<p>Let <span class="katex"><span data-ms-d="b">c</span></span> be</p>')).toBe('<p>Let <span class="katex"><span>c</span></span> be</p>');
  });

  test('returns null for HTML without hints or without changes', () => {
    expect(applyStyleHints('<p>plain</p>', { document })).toBeNull();
    expect(applyStyleHints('<p data-ms-w="4">plain</p>', { document })).toBeNull();
  });

  test('protectHintedParagraphs retags hinted inline-only divs and keeps their attributes', () => {
    const doc = new DOMParser().parseFromString(
      '<body><div class="pos" data-ms-grid="2"><span data-ms-d="b">A</span><span data-ms-d="b">B</span></div><div data-ms-w="7"><p>block</p></div><div>plain</div></body>',
      'text/html'
    );
    expect(protectHintedParagraphs(doc)).toBe(1);
    expect(doc.body.innerHTML).toBe('<p class="pos" data-ms-grid="2"><span data-ms-d="b">A</span><span data-ms-d="b">B</span></p><div data-ms-w="7"><p>block</p></div><div>plain</div>');
  });

  test('stripHintAttributes removes every data-ms-* attribute', () => {
    expect(stripHintAttributes('<div data-ms-d="b" data-ms-grid=2 class="x">a</div>')).toBe('<div class="x">a</div>');
  });
});
