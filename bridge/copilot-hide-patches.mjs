// MessageDisplay hook output: the same lines without canvas patches. The stored message keeps them.
const { delta } = JSON.parse(await Bun.stdin.text());
const shown = delta.split("\n").filter((line) => !/^\s*\{"op":/.test(line)).join("\n");
if (shown !== delta) {
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "MessageDisplay", displayContent: shown } }));
}
