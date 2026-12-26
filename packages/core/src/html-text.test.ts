import { assert, describe, it } from "@effect/vitest";
import { readBreakText } from "./html-text.ts";

function read(html: string) {
  const result = readBreakText(html);

  return result.kind === "text" ? result.text : result;
}

// Every expectation was recorded from Chromium parsing the same markup into a template element.
describe("readBreakText", () => {
  it("decodes the references a browser decodes", () => {
    assert.strictEqual(read("&copy; &mdash; &hellip; &euro; &AMP;"), "© — … € &");
    assert.strictEqual(
      read("a &amp no semicolon &copy2026 &notin x"),
      "a & no semicolon ©2026 ¬in x",
    );
    assert.strictEqual(read("&#128;&#x2014;&#38"), "€—&");
    assert.strictEqual(read("&#0;&#xD800;&#x110000;"), "\ufffd\ufffd\ufffd");
    assert.strictEqual(read("& &; &x &1;"), "& &; &x &1;");
  });

  it("reads br in every spelling and normalizes line endings", () => {
    assert.strictEqual(read("a<br>b<BR/>c<br class='x>'>d</br>e"), "a\nb\nc\nd\ne");
    assert.strictEqual(read("a\r\nb\rc"), "a\nb\nc");
  });

  it("keeps a bare less-than sign and drops stray or unfinished tags", () => {
    assert.strictEqual(read("a < b, 1<2, <>"), "a < b, 1<2, <>");
    assert.strictEqual(read("a</i>b<body>c<!doctype html>d"), "abcd");
    assert.strictEqual(read('a<br title="'), "a");
  });

  it("rejects elements and comments", () => {
    for (const html of ["<b>x</b>", "<p>", "<br></p>", "<td>", "<!-- x -->", "<?x>", "</ x>"])
      assert.deepStrictEqual(read(html), { kind: "markup" }, html);
  });

  it("names a reference that needs a full HTML parser", () => {
    assert.deepStrictEqual(read("a &NotEqualTilde; b"), {
      kind: "unknownEntity",
      name: "NotEqualTilde",
    });
  });

  it("returns any escaped text unchanged", () => {
    const pieces = [
      "<",
      ">",
      "&",
      "&amp;",
      "'",
      '"',
      "\n",
      " ",
      "br",
      "/",
      "é",
      "😀",
      "#",
      ";",
      "1",
    ];

    for (const first of pieces) {
      for (const second of pieces) {
        for (const third of pieces) {
          const text = first + second + third;
          const escaped = text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
          assert.strictEqual(read(escaped), text);
        }
      }
    }
  });
});
