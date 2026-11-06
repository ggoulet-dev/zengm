import { assert, beforeEach, test } from "vitest";
import { g } from "../../util/index.ts";
import { idb } from "../../db/index.ts";
import { resetCache, resetG } from "../../../test/helpers.ts";
import loadGameAttributes from "./loadGameAttributes.ts";

beforeEach(async () => {
	resetG();
	await resetCache({});
});

test("a league saved before clauses existed loads with them off", async () => {
	delete (g as any).contractClauses;
	await idb.cache.gameAttributes.put({ key: "season", value: 2025 });

	await loadGameAttributes();

	assert.strictEqual(g.get("contractClauses"), false);
});

test("a league that stores the setting keeps it", async () => {
	await idb.cache.gameAttributes.put({ key: "contractClauses", value: true });

	await loadGameAttributes();

	assert.strictEqual(g.get("contractClauses"), true);
});
