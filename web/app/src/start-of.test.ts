import { expect, test } from "bun:test";
import { latestOf, startOf } from "./start-of";

test("a reply begins with its first words, without markdown and without what it draws", () => {
  expect(startOf("# All is **well**\n\nMore.")).toBe("All is well");
  expect(startOf("- See [the plan](https://example.com/a) for `now`")).toBe("See the plan for now");
  expect(startOf('{"op":"add","path":"/root","value":"a"}\n{"op":"add","path":"/elements/a","value":{"type":"Text","props":{"text":"x"},"children":[]}}\nIt is on the canvas.')).toBe("It is on the canvas.");
  expect(startOf("```js\nlet a = 1\n```\n\n---\n\n2. The second")).toBe("The second");
  expect(startOf("a snake_case word")).toBe("a snake_case word");
  expect(startOf("")).toBe("");
});

test("while it writes, its latest words count, and never what it draws or a line that is not whole", () => {
  expect(latestOf("I read the plan.\n\nNow I **draw** it.\n\n")).toBe("Now I draw it.");
  expect(latestOf('I draw it.\n\n{"op":"add","path":"/root","value":"a"}\n{"op":"add","pa')).toBe("I draw it.");
  expect(latestOf('{"op":"add","pa')).toBe("");
});
