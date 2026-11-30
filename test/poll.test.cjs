const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { test } = require('node:test');
const { io } = require('socket.io-client');

test('poll lifecycle and socket permissions', { timeout: 15000 }, async t => {
	const server = spawn(process.execPath, ['server/dist/src/index.js'], {
		env: { ...process.env, PORT: '0' },
		stdio: ['ignore', 'pipe', 'inherit'],
	});
	t.after(() => server.kill());
	const [output] = await once(server.stdout, 'data', { signal: AbortSignal.timeout(5000) });
	const [, port] = String(output).match(/server listening on (\d+)/);
	const base = 'http://127.0.0.1:' + port;
	const create = data => fetch(base + '/polls', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(data),
	});
	const connect = async (pollID, voterID = randomUUID(), creatorToken) => {
		const socket = io(base, { path: '/socket/', auth: { pollID, voterID, creatorToken } });
		t.after(() => socket.close());
		await once(socket, 'connect', { signal: AbortSignal.timeout(4000) });
		return socket;
	};
	const request = (socket, event, ...args) => socket.timeout(3000).emitWithAck(event, ...args);

	assert.equal((await create({ title: ' ', options: ['A', 'B'], timerSeconds: null })).status, 400);
	assert.equal((await create({ title: 'Lunch?', options: ['A', ' a '], timerSeconds: null })).status, 400);
	assert.equal((await create({ title: 'Lunch?', options: ['A', 'B'], timerSeconds: 0 })).status, 400);
	const response = await create({ title: ' Lunch? ', options: [' A ', 'B'], timerSeconds: null });
	assert.equal(response.status, 201);
	const { pollID, creatorToken } = await response.json();
	const creatorID = randomUUID();
	const creator = await connect(pollID, creatorID, creatorToken);
	const voterID = randomUUID();
	const voter = await connect(pollID, voterID);
	const initial = (await request(voter, 'poll:sync')).value;
	assert.equal(initial.poll.title, 'Lunch?');
	const [first, second] = initial.poll.votes;
	assert.equal(first.option, 'A');
	assert.equal((await request(voter, 'poll:manage', 'close')).status, 403);
	assert.equal((await request(voter, 'poll:vote', { vote: first.id })).status, 400);
	assert.equal((await request(voter, 'poll:vote', randomUUID())).status, 400);
	assert.equal((await request(voter, 'poll:sync')).value.voted, false);
	const update = once(creator, 'poll:updated', { signal: AbortSignal.timeout(3000) });
	assert.equal((await request(voter, 'poll:vote', first.id)).ok, true);
	assert.equal((await update)[0].votes[0].numOfVotes, 1);
	voter.close();
	const refreshedVoter = await connect(pollID, voterID);
	assert.equal((await request(refreshedVoter, 'poll:sync')).value.voted, true);
	assert.equal((await request(refreshedVoter, 'poll:vote', second.id)).status, 409);
	const anotherVoter = await connect(pollID);
	assert.equal((await request(anotherVoter, 'poll:vote', second.id)).ok, true);
	creator.close();
	const refreshedCreator = await connect(pollID, creatorID, creatorToken);
	assert.deepEqual((await request(refreshedCreator, 'poll:sync')).value.poll.votes.map(vote => vote.numOfVotes), [1, 1]);
	const closed = await request(refreshedCreator, 'poll:manage', 'close');
	assert.equal(closed.value.done, true);
	assert.deepEqual(await request(refreshedCreator, 'poll:manage', 'close'), closed);
	assert.equal((await request(anotherVoter, 'poll:vote', second.id)).status, 409);
	assert.deepEqual((await (await fetch(base + '/polls/' + pollID)).json()).poll.votes.map(vote => vote.numOfVotes), [1, 1]);

	const timed = await (await create({ title: 'Timer', options: ['A', 'B'], timerSeconds: 1 })).json();
	const timerCreator = await connect(timed.pollID, creatorID, timed.creatorToken);
	const observer = await connect(timed.pollID);
	assert.equal((await request(observer, 'poll:manage', 'start')).status, 403);
	const started = await request(timerCreator, 'poll:manage', 'start');
	assert.equal(started.ok, true);
	const repeated = await request(timerCreator, 'poll:manage', 'start');
	assert.equal(repeated.value.deadline, started.value.deadline);
	timerCreator.close();
	const options = { signal: AbortSignal.timeout(3000) };
	let [snapshot] = await once(observer, 'poll:updated', options);
	if (!snapshot.done) [snapshot] = await once(observer, 'poll:updated', options);
	assert.equal(snapshot.done, true);
	assert.equal((await request(observer, 'poll:vote', snapshot.votes[0].id)).status, 409);

	const data = { title: 'Capacity check', options: ['A', 'B'], timerSeconds: null };
	for (let index = 0; index < 28; index++) {
		assert.equal((await create(data)).status, 201);
	}
	const throttled = await create(data);
	assert.equal(throttled.status, 429);
	assert(Number(throttled.headers.get('Retry-After')) > 0);
	assert.equal((await fetch(base + '/polls/' + pollID)).status, 200);
});
