'use strict';
// Functions that make classes: with variables of their own, from a class they are given, and with
// fields that only the data names.
const withLog = (Base, log) =>
	class extends Base {
		run(x) {
			log.push(`run ${x}`);
			return super.run(x);
		}
	};

class Job {
	run(x) {
		return x * 2;
	}
}
class BigJob extends Job {
	run(x) {
		return super.run(x) + 100;
	}
}

function defineTax(name, rate) {
	let made = 0;
	return class Tax {
		static label = name;
		constructor(net) {
			made += 1;
			this.net = net;
		}
		gross() {
			return this.net * (1 + rate);
		}
		static count() {
			return made;
		}
	};
}

class Settings {
	constructor(from) {
		for (const key of Object.keys(from))
			this[key] =
				from[key] !== null && typeof from[key] === 'object' ? new Settings(from[key]) : from[key];
	}
	at(path) {
		return path.split('.').reduce((x, key) => (x == null ? x : x[key]), this);
	}
}

exports.main = function main() {
	const log = [];
	const Small = withLog(Job, log);
	const Large = withLog(BigJob, log);
	console.log(new Small().run(4), new Large().run(1), log);
	console.log(new Large() instanceof BigJob, new Small() instanceof Large);

	const Low = defineTax('low', 0.5);
	const High = defineTax('high', 1);
	const taxes = [new Low(10), new High(10), new Low(4)];
	console.log(
		taxes.map((t) => t.gross()),
		Low.count(),
		High.count(),
		Low.label,
		High.label,
	);
	console.log(taxes[0] instanceof Low, taxes[0] instanceof High, taxes[1]);

	const settings = new Settings({ db: { host: 'local', port: 1 }, debug: true });
	settings.extra = 'more';
	settings.db.port += 1;
	console.log(settings.at('db.host'), settings.at('db.none.deeper'), settings);
	console.log(
		'extra' in settings,
		'none' in settings,
		Object.keys(settings),
		JSON.stringify(settings),
	);
	delete settings.extra;
	for (const key in settings) console.log(key, typeof settings[key]);
};
