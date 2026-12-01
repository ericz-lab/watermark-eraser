import { expect, test } from "bun:test";
import { parseBoxes } from "./kind.ts";

test("boxes are read from the model's answer, also inside a code block", () => {
  expect(parseBoxes('```json\n{"boxes":[[100,200,300,400],[5,5,5,9],["a",1,2,3],[-10,0,1200,500]]}\n```')).toEqual([[0.1, 0.2, 0.3, 0.4], [0, 0, 1, 0.5]]);
  expect(parseBoxes('{"boxes":[]}')).toEqual([]);
  expect(parseBoxes("I see none")).toBeNull();
  expect(parseBoxes('{"boxes":1}')).toBeNull();
});
