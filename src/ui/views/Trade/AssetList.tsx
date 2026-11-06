import { helpers } from "../../util/helpers.ts";
import { getCols } from "../../../common/getCols.ts";
import type { View } from "../../../common/types.ts";
import { Dropdown } from "react-bootstrap";
import { useState } from "react";
import type { ReactNode } from "react";
import clsx from "clsx";
import { ContractAmount, ContractExp } from "../../components/contract.tsx";
import { PlayerNameLabels } from "../../components/PlayerNameLabels.tsx";
import { OvrBadge } from "../../components/OvrBadge.tsx";
import type { HandleToggle } from "./index.tsx";
import { orderBy, range } from "../../../common/utils.ts";
import { SafeHtml } from "../../components/SafeHtml.tsx";

type HandleBulk = (
	type: "check" | "clear",
	userOrOther: "other" | "user",
	playerOrPick: "pick" | "player",
	draftRoundOnly?: number,
) => Promise<void>;

type UserOrOther = "user" | "other";

type TradeProps = View<"trade">;
type Stats = TradeProps["stats"];
type Picks = TradeProps["userPicks"];
type Roster = TradeProps["otherRoster"];

type SortKey = string;

const SORTS: Record<string, string> = {
	ovr: "Ovr",
	value: "Trade value",
	pot: "Pot",
	age: "Age",
	salary: "Salary",
	exp: "Contract expiration",
	name: "Name",
};

const TIER_CHIPS: Record<string, string> = {
	Franchise: "gm-chip-ink",
	Elite: "gm-chip-blue",
	Top: "gm-chip-blue-soft",
};

// Hockey: what the AI team thinks the asset is worth, summed across both sides when it decides
const TradeValue = ({
	tradeValue,
}: {
	tradeValue:
		| { value: number; tier: string | undefined; bar: number }
		| undefined;
}) => {
	if (!tradeValue) {
		return null;
	}

	const { value, tier, bar } = tradeValue;
	return (
		<div
			className="d-flex align-items-center justify-content-end gap-1 small mt-1"
			title={`Trade value ${value === 0 ? "<1" : value}: what the other team thinks this asset is worth`}
		>
			{tier ? (
				<span
					className={clsx("gm-chip", TIER_CHIPS[tier] ?? "gm-chip-muted")}
					style={{ fontSize: 9 }}
				>
					{tier}
				</span>
			) : null}
			<div
				className="rounded-pill flex-shrink-0"
				style={{ width: 48, height: 6, background: "var(--gm-line-soft)" }}
			>
				<div
					className="rounded-pill h-100"
					style={{
						width: `${Math.round(100 * bar)}%`,
						background: "var(--gm-blue)",
					}}
				/>
			</div>
		</div>
	);
};

// Skip toggles for clicks on controls, the name block (stats popover), or React events bubbling from portals
const shouldIgnoreClick = (currentTarget: HTMLElement, target: EventTarget) =>
	!(target instanceof Element) ||
	!currentTarget.contains(target) ||
	!!target.closest("a, button, input, label, [data-no-toggle]");

const AssetRow = ({
	badge,
	children,
	disabled,
	excludeChecked,
	excludeDisabled,
	excludeTitle,
	included,
	includeLabel,
	onToggleExclude,
	onToggleInclude,
	right,
	tone,
	title,
}: {
	badge: ReactNode;
	children: ReactNode;
	disabled?: boolean;
	excludeChecked: boolean;
	excludeDisabled?: boolean;
	excludeTitle: string;
	included: boolean;
	includeLabel: string;
	onToggleExclude: () => void;
	onToggleInclude: () => void;
	right: ReactNode;
	tone?: "warning" | "muted";
	title?: string;
}) => {
	return (
		<div
			className={clsx("d-flex align-items-center gap-2 px-2 py-2 rounded-3", {
				"opacity-50": tone === "muted",
			})}
			style={{
				border: `1px solid ${
					included
						? "var(--gm-blue)"
						: tone === "warning"
							? "var(--gm-amber)"
							: "var(--gm-line-soft)"
				}`,
				background: included
					? "var(--gm-blue-wash)"
					: tone === "warning"
						? "var(--gm-amber-soft)"
						: "transparent",
				cursor: disabled ? "default" : "pointer",
			}}
			title={title}
			role="button"
			tabIndex={0}
			onClick={(event) => {
				if (
					!disabled &&
					!shouldIgnoreClick(event.currentTarget, event.target)
				) {
					onToggleInclude();
				}
			}}
			onKeyDown={(event) => {
				if (
					!disabled &&
					event.target === event.currentTarget &&
					(event.key === "Enter" || event.key === " ")
				) {
					event.preventDefault();
					onToggleInclude();
				}
			}}
		>
			<input
				className="form-check-input m-0 flex-shrink-0"
				type="checkbox"
				aria-label={includeLabel}
				checked={included}
				disabled={disabled}
				onChange={onToggleInclude}
			/>
			{badge}
			<div className="flex-grow-1" style={{ minWidth: 0 }}>
				{children}
			</div>
			<div className="text-end flex-shrink-0 fw-semibold">{right}</div>
			<label
				className="d-flex flex-column align-items-center flex-shrink-0 gm-label m-0"
				style={{ fontSize: 9 }}
				title={excludeTitle}
			>
				Excl.
				<input
					className="form-check-input m-0"
					type="checkbox"
					aria-label={excludeTitle}
					checked={excludeChecked}
					disabled={excludeDisabled}
					onChange={onToggleExclude}
				/>
			</label>
		</div>
	);
};

const PlayerRows = ({
	challengeNoRatings,
	handleToggle,
	roster,
	search,
	sortKey,
	stats,
	userOrOther,
}: {
	challengeNoRatings: boolean;
	handleToggle: HandleToggle;
	roster: Roster;
	search: string;
	sortKey: SortKey;
	stats: Stats;
	userOrOther: UserOrOther;
}) => {
	const statCols = getCols(stats.map((stat) => `stat:${stat}`));

	const query = search.trim().toLowerCase();
	const filtered = query
		? roster.filter((p) =>
				`${p.firstName} ${p.lastName}`.toLowerCase().includes(query),
			)
		: roster;

	const sorted = [...filtered].sort((a, b) => {
		if (sortKey.startsWith("stat:")) {
			const stat = sortKey.slice(5);
			const get = (p: Roster[number]) =>
				(p.stats as unknown as Record<string, number | undefined>)[stat] ?? 0;
			return get(b) - get(a);
		}

		switch (sortKey) {
			case "exp":
				return a.contract.exp - b.contract.exp;
			case "name":
				return a.lastName.localeCompare(b.lastName);
			case "age":
				return a.age - b.age;
			case "salary":
				return b.contract.amount - a.contract.amount;
			case "pot":
				return b.ratings.pot - a.ratings.pot;
			case "value":
				return (b.tradeValue?.value ?? 0) - (a.tradeValue?.value ?? 0);
			default:
				return b.ratings.ovr - a.ratings.ovr;
		}
	});

	return (
		<>
			{sorted.map((p) => {
				const blocked = p.excluded || p.untradable;
				return (
					<AssetRow
						key={p.pid}
						badge={
							challengeNoRatings ? null : (
								<OvrBadge
									ovr={p.ratings.ovr}
									className="flex-shrink-0"
									title="Overall"
								/>
							)
						}
						disabled={p.untradable}
						excludeChecked={blocked}
						excludeDisabled={p.untradable}
						excludeTitle={
							p.untradableMsg ?? "Exclude this player from counter offers"
						}
						included={p.included}
						includeLabel={`Include ${p.firstName} ${p.lastName} in trade`}
						onToggleExclude={() => {
							handleToggle(userOrOther, "player", "exclude", p.pid);
						}}
						onToggleInclude={() => {
							handleToggle(userOrOther, "player", "include", p.pid);
						}}
						right={
							<>
								<ContractAmount p={p} />
								<TradeValue tradeValue={p.tradeValue} />
							</>
						}
						title={p.untradableMsg}
						tone={
							blocked && !p.included
								? "muted"
								: p.clauseRefusal && !p.included
									? "warning"
									: undefined
						}
					>
						<div className="text-truncate" data-no-toggle>
							<PlayerNameLabels
								pid={p.pid}
								injury={p.injury}
								jerseyNumber={p.jerseyNumber}
								skills={p.ratings.skills}
								defaultWatch={p.watch}
								firstName={p.firstName}
								firstNameShort={p.firstNameShort}
								lastName={p.lastName}
							/>
							{p.clauseRefusal ? (
								<span className="badge bg-danger ms-1" title={p.clauseRefusal}>
									Refuses
								</span>
							) : null}
						</div>
						<div className="small text-body-secondary">
							{p.ratings.pos} · {p.age}
							{!challengeNoRatings ? <> · pot {p.ratings.pot}</> : null} · thru{" "}
							<ContractExp p={p} />
						</div>
						{stats.length > 0 ? (
							<div className="small text-body-secondary">
								{stats.map((stat, i) => (
									<span key={stat} className="me-2">
										{statCols[i]!.title}{" "}
										{helpers.roundStat(p.stats[stat], stat)}
									</span>
								))}
							</div>
						) : null}
					</AssetRow>
				);
			})}
		</>
	);
};

const PickRows = ({
	handleToggle,
	picks,
	userOrOther,
}: {
	handleToggle: HandleToggle;
	picks: Picks;
	userOrOther: UserOrOther;
}) => {
	return (
		<>
			{orderBy(picks, ["season", "round", "pick"]).map((pick) => (
				<AssetRow
					key={pick.dpid}
					badge={
						<span className="gm-chip gm-chip-muted flex-shrink-0">PK</span>
					}
					excludeChecked={pick.excluded}
					excludeTitle="Exclude this pick from counter offers"
					included={pick.included}
					includeLabel={`Include ${pick.desc} in trade`}
					onToggleExclude={() => {
						handleToggle(userOrOther, "pick", "exclude", pick.dpid);
					}}
					onToggleInclude={() => {
						handleToggle(userOrOther, "pick", "include", pick.dpid);
					}}
					right={<TradeValue tradeValue={pick.tradeValue} />}
					tone={pick.excluded && !pick.included ? "muted" : undefined}
				>
					<SafeHtml dirty={pick.desc} />
				</AssetRow>
			))}
		</>
	);
};

const AssetList = ({
	challengeNoRatings,
	handleBulk,
	handleToggle,
	numDraftRounds,
	picks,
	roster,
	stats,
	userOrOther,
}: {
	challengeNoRatings: boolean;
	handleBulk: HandleBulk;
	handleToggle: HandleToggle;
	numDraftRounds: number;
	picks: Picks;
	roster: Roster;
	stats: Stats;
	userOrOther: UserOrOther;
}) => {
	const [sortKey, setSortKey] = useState<SortKey>(
		challengeNoRatings ? "name" : "ovr",
	);

	const [search, setSearch] = useState("");
	const statCols = getCols(stats.map((stat) => `stat:${stat}`));

	const userOrOtherKey = `${userOrOther[0]!.toUpperCase()}${userOrOther.slice(
		1,
	)}`;

	return (
		<>
			<div className="d-flex flex-wrap align-items-center gap-2 mb-2">
				<Dropdown className="d-inline-block">
					<Dropdown.Toggle
						variant="secondary"
						id={`trade-players-bulk-${userOrOtherKey}`}
						className="btn-sm"
					>
						Bulk exclude
					</Dropdown.Toggle>
					<Dropdown.Menu>
						<Dropdown.Item
							onClick={() => {
								handleBulk("check", userOrOther, "player");
							}}
						>
							Make all untradeable
						</Dropdown.Item>
						<Dropdown.Item
							onClick={() => {
								handleBulk("clear", userOrOther, "player");
							}}
						>
							Clear all untradeable
						</Dropdown.Item>
					</Dropdown.Menu>
				</Dropdown>
				<input
					type="search"
					className="form-control form-control-sm w-auto flex-grow-1"
					style={{ minWidth: 100, maxWidth: 160 }}
					placeholder="Search"
					aria-label="Search players"
					value={search}
					onChange={(event) => {
						setSearch(event.currentTarget.value);
					}}
				/>
				<select
					className="form-select form-select-sm w-auto"
					aria-label="Sort players"
					value={sortKey}
					onChange={(event) => {
						setSortKey(event.currentTarget.value);
					}}
				>
					{Object.entries(SORTS)
						.filter(
							([key]) =>
								(!challengeNoRatings || (key !== "ovr" && key !== "pot")) &&
								(key !== "value" || roster.some((p) => p.tradeValue)),
						)
						.map(([key, label]) => (
							<option key={key} value={key}>
								Sort: {label}
							</option>
						))}
					{stats.map((stat, i) => (
						<option key={stat} value={`stat:${stat}`}>
							Sort: {statCols[i]!.title}
						</option>
					))}
				</select>
			</div>
			<div
				className="d-flex flex-column gap-1 small-scrollbar"
				style={{ maxHeight: 520, overflowY: "auto" }}
			>
				<PlayerRows
					challengeNoRatings={challengeNoRatings}
					handleToggle={handleToggle}
					roster={roster}
					search={search}
					sortKey={sortKey}
					stats={stats}
					userOrOther={userOrOther}
				/>
			</div>

			<div className="d-flex align-items-center gap-2 mt-3 mb-2">
				<span className="gm-label">Draft picks</span>
				<Dropdown className="d-inline-block ms-auto">
					<Dropdown.Toggle
						variant="secondary"
						id={`trade-picks-bulk-${userOrOtherKey}`}
						className="btn-sm"
					>
						Bulk exclude
					</Dropdown.Toggle>
					<Dropdown.Menu>
						<Dropdown.Item
							onClick={() => {
								handleBulk("check", userOrOther, "pick");
							}}
						>
							Make all untradeable
						</Dropdown.Item>
						{range(numDraftRounds).map((i) => (
							<Dropdown.Item
								key={i}
								onClick={() => {
									handleBulk("check", userOrOther, "pick", i + 1);
								}}
							>
								Make all {helpers.ordinal(i + 1)} round picks untradeable
							</Dropdown.Item>
						))}
						<Dropdown.Item
							onClick={() => {
								handleBulk("clear", userOrOther, "pick");
							}}
						>
							Clear all untradeable
						</Dropdown.Item>
					</Dropdown.Menu>
				</Dropdown>
			</div>
			<div className="d-flex flex-column gap-1">
				<PickRows
					handleToggle={handleToggle}
					picks={picks}
					userOrOther={userOrOther}
				/>
				{picks.length === 0 ? (
					<div className="small text-body-secondary">None</div>
				) : null}
			</div>
		</>
	);
};

export default AssetList;
