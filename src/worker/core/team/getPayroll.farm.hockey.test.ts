import { assert, beforeEach, test } from "vitest";
import { g } from "../../util/index.ts";
import { idb } from "../../db/index.ts";
import { resetCache, resetG } from "../../../test/helpers.ts";
import { DEFAULT_LEVEL } from "../../../common/budgetLevels.ts";
import { player } from "../index.ts";
import {
	addContract,
	createContract,
	endContractEarly,
	payContracts,
} from "../contract/index.ts";
import getPayroll from "./getPayroll.ts";
import getContracts from "./getContracts.ts";
import { FARM_CAP_RELIEF } from "../../../common/constants.hockey.ts";

const genPlayer = (tid: number, amount: number, farm?: boolean) => {
	const p = player.generate(tid, 25, 2010, true, DEFAULT_LEVEL);
	p.contractDemand!.amount = amount;
	p.contractDemand!.exp = g.get("season") + 2;
	if (farm) {
		p.farm = true;
	}
	return p;
};

beforeEach(async () => {
	resetG();
	await resetCache({
		players: [
			genPlayer(0, 2000),
			genPlayer(0, 3000),
			genPlayer(0, g.get("minContract"), true), // fully buried
			genPlayer(0, 5000, true), // partially buried
		],
	});
});

test("cap view applies buried-contract relief to farm players", async () => {
	const payroll = await getPayroll(0);
	assert.strictEqual(payroll, 2000 + 3000 + 0 + (5000 - FARM_CAP_RELIEF));
});

test("cash view (payContracts) counts full salaries", async () => {
	const numGames = g.get("numGames");
	const paid = await payContracts(0);
	assert.closeTo(
		paid,
		(2000 + 3000 + g.get("minContract") + 5000) / numGames,
		1e-9,
	);
});

test("released players' dead money always counts in full", async () => {
	// Released by team 0, now on another organization's farm
	const released = player.generate(1, 25, 2010, true, DEFAULT_LEVEL);
	released.farm = true;
	released.contractDemand!.amount = 4000;
	released.contractDemand!.exp = g.get("season") + 1;
	addContract(
		released,
		createContract({ contract: released.contractDemand!, type: "unknown" }),
	);
	endContractEarly(released, {
		season: g.get("season"),
		phase: g.get("phase"),
		tid: 0,
	});
	await idb.cache.players.add(released);

	const payroll = await getPayroll(0);
	assert.strictEqual(
		payroll,
		2000 + 3000 + 0 + (5000 - FARM_CAP_RELIEF) + 4000,
	);
});

test("ContractInfo overload matches the tid overload", async () => {
	const contracts = await getContracts(0);
	const fromContracts = await getPayroll(contracts);
	const fromTid = await getPayroll(0);
	assert.strictEqual(fromContracts, fromTid);
});

test("no relief when the farm system is disabled", async () => {
	g.setWithoutSavingToDB("farmSystem", false);
	const payroll = await getPayroll(0);
	assert.strictEqual(payroll, 2000 + 3000 + g.get("minContract") + 5000);
});
