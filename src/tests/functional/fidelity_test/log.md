## Context

`src/tests/functional/fidelity_test/input.html` is a html page
`src/tests/functional/fidelity_test/output.md` is the output MarkSnip produced out of the input

## Problem

1. When you compare the input and output, even though they are in different format, but I expect the text and image alignment, the intention of H1, H2, H3, tables, section text and body text, and the layout, should be consistent between the two.

Some things are there in the input but missing in the output

- `赛道 锁屏小组件背单词 · 这一波最早做出量的 · 共 9 家在做,3 家赚到钱 · 近 3 个月又进来 7 家 看这条赛道 →` is in the input but missing in the output 

- `估算月收入 月下载 ... 开发者` is a table layout in the input, somehow it is not formatted as a table in the output

- `9 月下旬起在 Meta 用土耳其语、越南语等投数百条「我把单词放上锁屏」短视频。` is large and bold text in the input, but is a normal text in the output

- `能学什么 ... 谁做的` is a tiled layout in the input, but it is flat and plain in the output

JJ: 

- The above 4 issues are all invalid, this is the way the converter works by designed.
- Does that mean the offscreen HTML document does not have any CSS styling applied?
- Is it the case for all html to markdown converters?
- Is it technically feasible and promising that we can retain as much as formatting as possible from the HTML input?
- What is the minimum effort to retain high level layout and text size applied by CSS?

2. There should be some meta data fetch from the original page, no need to have additional files for them, just build them in the same output markdown file at the top. I've put them in the output as follows:

```
## Original source

Url - https://stringers.io/appdb/#app/ios_6775767149
Title - Widget Vocabulary: Learn Words
Author -
Date -
```

What is the minimum effort to achieve this?

## Expectation

1. Draft a solution in `solution.md` regarding how to fix the problem, and how to implement the solution the best way .
2. Draft a plan on how to verify input and output going forward in `solution.md` .

---

1. Can you summarize your solutions to the problems mentioned?
2. Can you verify if the solutions are well aligned with the current architecture?

---

What is the code implementation plan?

---

1. Go ahead to execute the plan.
2. Run the test with the same input and generate a new output in `expected_output.md`
3. Please note never commit until I have reviewed and said go.

---

