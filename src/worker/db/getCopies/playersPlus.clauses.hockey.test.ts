import { assert, beforeEach, test } from "vitest";
import { g } from "../../util/index.ts";
import { player } from "../../core/index.ts";
import { idb } from "../index.ts";
import { resetCache, resetG } from "../../../test/helpers.ts";
import { DEFAULT_LEVEL } from "../../../common/budgetLevels.ts";
import { PLAYER } from "../../../common/constants.ts";

const getContract = async (tid: number) => {
	const p = player.generate(tid, 25, 2017, true, DEFAULT_LEVEL);
	p.born.year = g.get("season") - 30;
	p.contract.clause = "NMC";
	await resetCache({ players: [p] });

	const [p2] = await idb.getCopies.playersPlus(
		await idb.cache.players.getAll(),
		{
			attrs: ["contract"],
			season: g.get("season"),
			showNoStats: true,
			showRookies: true,
		},
	);
	return p2!.contract as any;
};

beforeEach(() => {
	resetG();
});

test("a rostered player's clause shows as active", async () => {
	assert.strictEqual((await getContract(0)).clauseActive, true);
});

test("a free agent's clause is only a demand, so it is not active", async () => {
	assert.strictEqual(
		(await getContract(PLAYER.FREE_AGENT)).clauseActive,
		false,
	);
});

test("no clause is shown when the setting is off", async () => {
	g.setWithoutSavingToDB("contractClauses", false);
	const contract = await getContract(0);
	assert.isUndefined(contract.clauseActive);
	assert.isUndefined(contract.clause);
});
