import { assert, beforeAll, test } from "vitest";
import { PHASE, PLAYER } from "../../../common/constants.ts";
import { resetG } from "../../../test/helpers.ts";
import { g } from "../../util/index.ts";
import {
	convertLegacyContracts,
	type LegacyPlayer,
} from "./convertLegacyContracts.ts";
import { contractToSummary, createContract } from "./index.ts";

// These guard the hockey blocks added to upstream's contract module: if a merge drops one, clauses are silently lost (for convertLegacyContracts, on a one-way save upgrade)

const basePlayer: LegacyPlayer = {
	draft: {
		round: 1,
		tid: 3,
		year: 2014,
	},
	retiredYear: Infinity,
	tid: 5,
};

const leagueState = {
	fractionCurrentSeasonPaid: 0.5,
	phase: PHASE.REGULAR_SEASON,
	season: 2019,
};

const convert = (p: LegacyPlayer) =>
	convertLegacyContracts({
		p,
		leagueState,
		releasedPlayers: [],
		releaseEvents: [],
		signingEvents: [],
	});

beforeAll(() => {
	resetG();
	g.setWithoutSavingToDB("season", 2019);
	g.setWithoutSavingToDB("phase", PHASE.REGULAR_SEASON);
});

test("a legacy save keeps the clause and no-trade list on the current contract", () => {
	const { contracts, contractDemand } = convert({
		...basePlayer,
		contract: {
			amount: 5000,
			exp: 2021,
			clause: "MNTC",
			noTradeTids: [1, 2, 9],
		},
		salaries: [
			{ season: 2017, amount: 1000 },
			{ season: 2018, amount: 5000 },
			{ season: 2019, amount: 5000 },
			{ season: 2020, amount: 5000 },
			{ season: 2021, amount: 5000 },
		],
	});

	assert.strictEqual(contractDemand, undefined);
	assert.strictEqual(contracts.length, 2);
	assert.strictEqual(contracts[0]!.clause, undefined);
	assert.strictEqual(contracts[1]!.clause, "MNTC");
	assert.deepStrictEqual(contracts[1]!.noTradeTids, [1, 2, 9]);
});

test("a legacy roster file without salaries keeps the clause", () => {
	const { contracts, contractDemand } = convert({
		...basePlayer,
		contract: { amount: 9000, exp: 2023, clause: "NMC" },
	});

	assert.strictEqual(contractDemand, undefined);
	assert.strictEqual(contracts.length, 1);
	assert.strictEqual(contracts[0]!.clause, "NMC");
});

test("a legacy free agent keeps the clause he asks for, without a stale no-trade list", () => {
	const { contracts, contractDemand } = convert({
		...basePlayer,
		tid: PLAYER.FREE_AGENT,
		contract: {
			amount: 4000,
			exp: 2022,
			clause: "MNTC",
			noTradeTids: [4, 7],
		},
		salaries: [{ season: 2018, amount: 2000 }],
	});

	assert.deepStrictEqual(contractDemand, {
		amount: 4000,
		exp: 2022,
		clause: "MNTC",
	});
	assert(contracts.every((contract) => contract.clause === undefined));
});

test("signing a demand carries its clause to the contract", () => {
	const contract = createContract({
		contract: { amount: 3000, exp: 2022, clause: "NTC" },
		type: "freeAgent",
	});

	assert.strictEqual(contract.clause, "NTC");
});

test("the summary of a signed contract shows its clause and no-trade list", () => {
	const contract = createContract({
		contract: { amount: 3000, exp: 2022, clause: "MNTC" },
		type: "freeAgent",
	});
	contract.noTradeTids = [6, 8];

	const summary = contractToSummary(contract);
	assert.strictEqual(summary.clause, "MNTC");
	assert.deepStrictEqual(summary.noTradeTids, [6, 8]);
});
