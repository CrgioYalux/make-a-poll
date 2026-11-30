import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Server } from 'socket.io';

const lifetime = 24 * 60 * 60 * 1000;
const maxTimerSeconds = 60 * 60;
const maxStoredPolls = 1000;
const creationWindowMs = 60_000;
const maxCreationsPerWindow = 30;
const pathToBuild = process.env.NODE_ENV === 'dev'
	? path.join(__dirname, '../../client/build')
	: path.join(__dirname, '../../../client/build');

type Poll = {
	title: string;
	votes: { id: string; option: string; numOfVotes: number }[];
	timerSeconds: number | null;
	deadline: number | null;
	expiresAt: number;
	done: boolean;
};

type StoredPoll = {
	poll: Poll;
	creatorToken: string;
	voters: Set<string>;
	timer?: NodeJS.Timeout;
};

type Reply<T> = (result: { ok: true; value: T } | { ok: false; status: number; message: string }) => void;

const app = express();
const server = http.createServer(app);
const io = new Server(server, { path: '/socket/' });
const polls = new Map<string, StoredPoll>();
const recentCreations: number[] = [];

app.use(express.json({ limit: '16kb' }));
app.use(express.static(pathToBuild));

function publicPoll(poll: Poll): Poll {
	return poll.done ? poll : {
		...poll,
		votes: poll.votes.map(vote => ({ ...vote, numOfVotes: 0 })),
	};
}

function publish(id: string, poll: Poll) {
	const creatorRoom = id + ':creator';
	io.to(id).except(creatorRoom).emit('poll:updated', publicPoll(poll));
	io.to(creatorRoom).emit('poll:updated', poll);
}

function closePoll(id: string, entry: StoredPoll) {
	if (entry.poll.done) return;
	entry.poll.done = true;
	clearTimeout(entry.timer);
	publish(id, entry.poll);
}

function getPoll(id: string) {
	const entry = polls.get(id);
	if (!entry) return;
	if (entry.poll.expiresAt <= Date.now()) {
		clearTimeout(entry.timer);
		polls.delete(id);
		io.to(id).emit('poll:expired');
		return;
	}
	if (entry.poll.deadline !== null && entry.poll.deadline <= Date.now()) {
		closePoll(id, entry);
	}
	return entry;
}

setInterval(() => {
	for (const id of polls.keys()) getPoll(id);
}, 60_000).unref();

app.post('/polls', (request, response) => {
	const body = request.body;
	const title = typeof body?.title === 'string' ? body.title.trim() : '';
	const options: string[] = Array.isArray(body?.options)
		? body.options.map((option: unknown) => typeof option === 'string' ? option.trim() : '')
		: [];
	const timerSeconds = body?.timerSeconds;
	if (
		!title || title.length > 120 || options.length < 2 || options.length > 10 ||
		options.some(option => !option || option.length > 80) ||
		new Set(options.map(option => option.toLowerCase())).size !== options.length ||
		(timerSeconds !== null && (!Number.isInteger(timerSeconds) || timerSeconds < 1 || timerSeconds > maxTimerSeconds))
	) {
		response.status(400).json({ message: 'Enter a question, 2–10 distinct options, and an optional timer from 1 second to 1 hour.' });
		return;
	}

	const now = Date.now();
	while (recentCreations.length > 0 && recentCreations[0] <= now - creationWindowMs) {
		recentCreations.shift();
	}
	if (recentCreations.length >= maxCreationsPerWindow) {
		const retryAfter = Math.ceil((recentCreations[0] + creationWindowMs - now) / 1000);
		response.set('Retry-After', String(retryAfter));
		response.status(429).json({ message: 'Too many polls were created recently. Try again in a minute.' });
		return;
	}

	if (polls.size >= maxStoredPolls) {
		for (const id of polls.keys()) getPoll(id);
		if (polls.size >= maxStoredPolls) {
			response.status(503).json({ message: 'The demo is at poll capacity. Try again later.' });
			return;
		}
	}

	const pollID = randomUUID();
	const creatorToken = randomUUID();
	const poll = {
		title,
		votes: options.map(option => ({ id: randomUUID(), option, numOfVotes: 0 })),
		timerSeconds,
		deadline: null,
		expiresAt: Date.now() + lifetime,
		done: false,
	};
	polls.set(pollID, { poll, creatorToken, voters: new Set() });
	recentCreations.push(now);
	response.status(201).json({ pollID, creatorToken });
});

app.get('/polls/:id', (request, response) => {
	const entry = getPoll(request.params.id);
	if (!entry) {
		response.status(404).json({ message: 'This poll is unavailable or has expired.' });
		return;
	}
	response.json({ poll: publicPoll(entry.poll) });
});

io.on('connection', socket => {
	const { pollID, voterID, creatorToken } = socket.handshake.auth;
	const validID = (value: unknown): value is string =>
		typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value);
	if (!validID(pollID) || !validID(voterID)) {
		socket.disconnect(true);
		return;
	}

	const unavailable = { ok: false, status: 404, message: 'This poll is unavailable or has expired.' } as const;
	socket.join(pollID);
	const canManage = polls.get(pollID)?.creatorToken === creatorToken && typeof creatorToken === 'string';
	if (canManage) socket.join(pollID + ':creator');

	socket.on('poll:sync', (reply: Reply<{ poll: Poll; voted: boolean; canManage: boolean }>) => {
		if (typeof reply !== 'function') return;
		const entry = getPoll(pollID);
		if (!entry) return reply(unavailable);
		reply({ ok: true, value: {
			poll: canManage ? entry.poll : publicPoll(entry.poll),
			voted: entry.voters.has(voterID),
			canManage,
		} });
	});

	socket.on('poll:vote', (optionID: unknown, reply: Reply<Poll>) => {
		if (typeof reply !== 'function') return;
		const entry = getPoll(pollID);
		if (!entry) return reply(unavailable);
		if (entry.poll.done) return reply({ ok: false, status: 409, message: 'Voting has closed.' });
		const option = entry.poll.votes.find(vote => vote.id === optionID);
		if (!option) return reply({ ok: false, status: 400, message: 'Choose an option from this poll.' });
		if (entry.voters.has(voterID)) return reply({ ok: false, status: 409, message: 'You already voted in this poll.' });
		entry.voters.add(voterID);
		option.numOfVotes += 1;
		reply({ ok: true, value: canManage ? entry.poll : publicPoll(entry.poll) });
		publish(pollID, entry.poll);
	});

	socket.on('poll:manage', (action: unknown, reply: Reply<Poll>) => {
		if (typeof reply !== 'function') return;
		const entry = getPoll(pollID);
		if (!entry) return reply(unavailable);
		if (entry.creatorToken !== creatorToken) {
			return reply({ ok: false, status: 403, message: 'Creator access is required.' });
		}
		if (action === 'close') {
			closePoll(pollID, entry);
		} else if (action === 'start' && !entry.poll.done && entry.poll.timerSeconds !== null) {
			if (entry.poll.deadline === null) {
				entry.poll.deadline = Date.now() + entry.poll.timerSeconds * 1000;
				entry.timer = setTimeout(() => {
					if (entry.poll.expiresAt <= Date.now()) getPoll(pollID);
					else closePoll(pollID, entry);
				}, entry.poll.timerSeconds * 1000);
				publish(pollID, entry.poll);
			}
		} else {
			return reply({ ok: false, status: 400, message: 'This timer cannot be started.' });
		}
		reply({ ok: true, value: entry.poll });
	});
});

const port = Number(process.env.PORT || 5000);
server.listen(port, () => {
	const address = server.address();
	if (address && typeof address !== 'string') console.log('server listening on ' + address.port);
});
