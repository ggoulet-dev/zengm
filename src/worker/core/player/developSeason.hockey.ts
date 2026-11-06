import limitRating from "./limitRating.ts";
import ovr from "./ovr.hockey.ts";
import { helpers } from "../../util/index.ts";
import type { PlayerRatings, RatingKey } from "../../../common/types.hockey.ts";
import { coachingEffect } from "../../../common/budgetLevels.ts";
import { uniform, realGauss } from "../../../common/random.ts";

type RatingFormula = {
	ageModifier: (age: number) => number;
	changeLimits: (age: number) => [number, number];
	posCoeff: (pos: string) => number;
};

const noGoalieDecorator = (
	func: (pos: string) => number,
): ((pos: string) => number) => {
	return (pos: string) => {
		if (pos === "G") {
			return 0;
		}

		return func(pos);
	};
};

const posCoeffCenter = noGoalieDecorator((pos: string) =>
	pos === "C" ? 2 : pos === "D" ? 1 : 0.5,
);
const posCoeffDefense = noGoalieDecorator((pos: string) =>
	pos === "D" ? 2 : pos === "C" ? 1 : 0.5,
);

const ratingsFormulas: Record<Exclude<RatingKey, "hgt">, RatingFormula> = {
	stre: {
		ageModifier: () => 0,
		changeLimits: () => [-Infinity, Infinity],
		posCoeff: (pos) => (pos === "D" ? 1.75 : 0.25),
	},
	spd: {
		ageModifier: (age: number) => {
			if (age <= 27) {
				return 0;
			}

			if (age <= 30) {
				return -2;
			}

			if (age <= 35) {
				return -3;
			}

			if (age <= 40) {
				return -4;
			}

			return -8;
		},
		changeLimits: () => [-12, 2],
		posCoeff: (pos) => (pos === "D" ? 1.5 : 1),
	},
	endu: {
		ageModifier: (age: number) => {
			if (age <= 23) {
				return uniform(0, 9);
			}

			if (age <= 30) {
				return 0;
			}

			if (age <= 35) {
				return -2;
			}

			if (age <= 40) {
				return -4;
			}

			return -8;
		},
		changeLimits: () => [-11, 19],
		posCoeff: () => 1,
	},
	pss: {
		ageModifier: () => 0,
		changeLimits: () => [-10, 10],
		posCoeff: posCoeffCenter,
	},
	wst: {
		ageModifier: () => 0,
		changeLimits: () => [-10, 10],
		posCoeff: noGoalieDecorator(() => 1.5),
	},
	sst: {
		ageModifier: () => 0,
		changeLimits: () => [-10, 10],
		posCoeff: noGoalieDecorator((pos: string) => (pos === "C" ? 0.75 : 1.5)),
	},
	stk: {
		ageModifier: () => 0,
		changeLimits: () => [-10, 10],
		posCoeff: noGoalieDecorator((pos: string) => {
			if (pos === "W") {
				return 2;
			}
			if (pos === "C") {
				return 1.5;
			}
			return 0.5;
		}),
	},
	oiq: {
		ageModifier: () => 0,
		changeLimits: () => [-10, 10],
		posCoeff: noGoalieDecorator((pos: string) =>
			pos === "C" ? 2 : pos === "W" ? 1 : pos === "D" ? 1 : 0.5,
		),
	},
	chk: {
		ageModifier: () => 0,
		changeLimits: () => [-10, 10],
		posCoeff: posCoeffDefense,
	},
	blk: {
		ageModifier: () => 0,
		changeLimits: () => [-10, 10],
		posCoeff: posCoeffDefense,
	},
	fcf: {
		ageModifier: () => 0,
		changeLimits: () => [-10, 10],
		posCoeff: posCoeffCenter,
	},
	diq: {
		ageModifier: () => 0,
		changeLimits: () => [-10, 10],
		posCoeff: posCoeffDefense,
	},
	glk: {
		ageModifier: () => 0,
		changeLimits: () => [-10, 10],
		posCoeff: (pos: string) => (pos === "G" ? 2 : 0.1),
	},
};

// Positive growth slows near the top of the scale: on a real-roster scale (p90 ~83, 99 generational)
// the +N/yr that carries a 55 prospect to the NHL must not carry an already-elite 85 to 99. Goalies
// are measured on glk itself, since their ovr is glk - 10 and the sim reads the raw rating.
const CEILING_FULL_GROWTH = 80;
const CEILING_MIN_GROWTH = 99;
const CEILING_MIN_MODIFIER = 0.2;
const ceilingModifier = (ratings: PlayerRatings) => {
	const level = ratings.pos === "G" ? ratings.glk : ovr(ratings);
	return helpers.bound(
		1 -
			((1 - CEILING_MIN_MODIFIER) * (level - CEILING_FULL_GROWTH)) /
				(CEILING_MIN_GROWTH - CEILING_FULL_GROWTH),
		CEILING_MIN_MODIFIER,
		1,
	);
};

// Cached for performance, since developSeason is called a lot in monteCarloPot
const ratingsFormulasEntries = helpers.entries(ratingsFormulas);

const calcBaseChange = (
	age: number,
	coachingLevel: number,
	pos: string,
): number => {
	let val: number;

	// Growth is front-loaded (18-21) so a prospect reaches his level before the NHL years, while
	// 22-25 stays modest: real-roster players of that age are already rated on their production.
	if (age <= 21) {
		val = pos === "G" ? 2 : 5;
	} else if (age <= 23) {
		val = pos === "G" ? 1 : 2;
	} else if (age <= 25) {
		val = pos === "G" ? 1 : 1.5;
	} else if (age <= 27) {
		val = 0;
	} else if (age <= 29) {
		val = -1;
	} else if (age <= 31) {
		val = -2;
	} else if (age <= 34) {
		val = -3;
	} else if (age <= 40) {
		val = -4;
	} else if (age <= 43) {
		val = -5;
	} else {
		val = -6;
	}

	// Noise is kept tight with a short upper tail: on a real-roster scale (p90 ~83, 99 generational)
	// a wide tail turns every good young player into a 97+. Goalies have a single rating amplified
	// by posCoeff 2, so their noise is narrower still, with a small positive drift to reach starter glk.
	if (pos === "G") {
		if (age <= 25) {
			val += helpers.bound(realGauss(1.8, 2), -3, 5);
		} else {
			val += helpers.bound(realGauss(0, 3), -2, 4);
		}
	} else if (age <= 23) {
		val += helpers.bound(realGauss(0, 4), -4, 10);
	} else if (age <= 25) {
		val += helpers.bound(realGauss(0, 3), -3, 7);
	} else {
		val += helpers.bound(realGauss(0, 3), -2, 4);
	}

	val *= 1 + (val > 0 ? 1 : -1) * coachingEffect(coachingLevel);

	return val;
};

const developSeason = (
	ratings: PlayerRatings,
	age: number,
	coachingLevel: number,
	// Usage-conditioned development (see usageDevModifier.hockey.ts): scales the POSITIVE component only, so misuse dampens growth (including breakout tails) but never accelerates decline. Always <= 1, so it can't escape changeLimits. Default 1 keeps every other call site bit-identical (same RNG call order and count).
	usageModifier: number = 1,
) => {
	// In young players, height can sometimes increase
	if (age <= 21) {
		const heightRand = Math.random();

		if (heightRand > 0.99 && age <= 20 && ratings.hgt <= 99) {
			ratings.hgt += 1;
		}

		if (heightRand > 0.999 && ratings.hgt <= 99) {
			ratings.hgt += 1;
		}
	}

	const baseChange = calcBaseChange(age, coachingLevel, ratings.pos);
	const positiveModifier = usageModifier * ceilingModifier(ratings);

	for (const [key, formula] of ratingsFormulasEntries) {
		const posCoeff = formula.posCoeff(ratings.pos);
		const ageModifier = formula.ageModifier(age);
		const changeLimits = formula.changeLimits(age);

		const growth = baseChange + ageModifier;
		const scaledGrowth = growth > 0 ? growth * positiveModifier : growth;

		ratings[key] = limitRating(
			ratings[key] +
				posCoeff *
					helpers.bound(
						scaledGrowth * uniform(0.2, 1.2),
						changeLimits[0],
						changeLimits[1],
					),
		);
	}
};

export default developSeason;
