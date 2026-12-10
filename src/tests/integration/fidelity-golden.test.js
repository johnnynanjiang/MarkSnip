/**
 * Fidelity cases (tests/functional/<case>/): a saved page run through the real
 * extraction + conversion pipeline, checked against the reviewed
 * expected_output.md and the case's assertions.json.
 *
 * To accept an intended output change, review the diff and run:
 *   UPDATE_FIDELITY=1 npx jest tests/integration/fidelity-golden.test.js
 */
const fs = require('fs');
const { listCases, loadCase, runCase, checkAssertions } = require('../helpers/fidelity');

const UPDATE = process.env.UPDATE_FIDELITY === '1';
const cases = listCases();

describe('fidelity cases', () => {
  test('at least one case exists', () => {
    expect(cases.length).toBeGreaterThan(0);
  });

  describe.each(cases)('%s', (name) => {
    const fidelityCase = loadCase(name);
    let result;

    beforeAll(() => {
      result = runCase(fidelityCase);
      if (UPDATE) {
        fs.writeFileSync(fidelityCase.expectedOutputPath, result.markdown);
      }
    });

    test('uses the style-hinted capture', () => {
      expect(fidelityCase.hinted).toBe(true);
    });

    test('Markdown matches expected_output.md', () => {
      expect(fs.existsSync(fidelityCase.expectedOutputPath)).toBe(true);
      expect(result.markdown).toBe(fs.readFileSync(fidelityCase.expectedOutputPath, 'utf8'));
    });

    const assertionIds = checkAssertions('', fidelityCase.assertions).map(item => item.id);
    test.each(assertionIds)('assertion: %s', (id) => {
      const item = checkAssertions(result.markdown, fidelityCase.assertions).find(entry => entry.id === id);
      if (!item.ok) {
        throw new Error(item.message);
      }
    });
  });
});
