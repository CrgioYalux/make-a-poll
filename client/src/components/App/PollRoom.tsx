import { FormEvent, useEffect, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { rememberPoll } from './history';

type Poll = {
	title: string;
	votes: { id: string; option: string; numOfVotes: number }[];
	timerSeconds: number | null;
	deadline: number | null;
	done: boolean;
};

type Snapshot = { poll: Poll; voted: boolean; canManage: boolean };
type Reply<T> = { ok: true; value: T } | { ok: false; status: number; message: string };

function getVoterID() {
	const existing = localStorage.getItem('poll:voter');
	if (existing) return existing;
	const id = crypto.randomUUID();
	localStorage.setItem('poll:voter', id);
	return id;
}

function Results({ poll }: { poll: Poll }) {
	const total = poll.votes.reduce((sum, vote) => sum + vote.numOfVotes, 0);
	return (
		<section className="poll-results" aria-label={poll.done ? 'Final results' : 'Live results'}>
			<h2>{poll.done ? 'Final results' : 'Live results'}</h2>
			<p aria-live="polite">{total} {total === 1 ? 'vote' : 'votes'} total</p>
			<ul className="poll-list">
				{poll.votes.map(vote => (
					<li key={vote.id}>
						<div className="poll-row"><span>{vote.option}</span><strong>{vote.numOfVotes}</strong></div>
						<progress aria-label={vote.option} max={total || 1} value={vote.numOfVotes} />
					</li>
				))}
			</ul>
		</section>
	);
}

function Countdown({ deadline }: { deadline: number }) {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		const tick = window.setInterval(() => setNow(Date.now()), 250);
		return () => window.clearInterval(tick);
	}, []);
	const remaining = Math.max(0, Math.ceil((deadline - now) / 1000));
	return <p>Time left {Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')}</p>;
}

export function PollRoom({ pollID, creatorMode, resultsOnly }: { pollID: string; creatorMode: boolean; resultsOnly: boolean }) {
	const socketRef = useRef<Socket>();
	const [snapshot, setSnapshot] = useState<Snapshot>();
	const [status, setStatus] = useState<'loading' | 'ready' | 'offline' | 'missing'>('loading');
	const [attempt, setAttempt] = useState(0);
	const [selected, setSelected] = useState('');
	const [pending, setPending] = useState(false);
	const [confirmEnd, setConfirmEnd] = useState(false);
	const [error, setError] = useState('');
	const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'fallback'>('idle');
	const votingLink = `${window.location.origin}/?pollID=${encodeURIComponent(pollID)}`;

	useEffect(() => {
		if (!/^[0-9a-f-]{36}$/i.test(pollID)) {
			setStatus('missing');
			return;
		}
		const socket = io({
			path: '/socket/',
			auth: {
				pollID,
				voterID: getVoterID(),
				creatorToken: creatorMode && !resultsOnly ? localStorage.getItem(`poll:creator:${pollID}`) : undefined,
			},
		});
		socketRef.current = socket;
		setStatus('loading');
		socket.on('connect', () => {
			socket.timeout(5000).emit('poll:sync', (failure: Error | null, result: Reply<Snapshot>) => {
				if (socketRef.current !== socket) return;
				if (failure) {
					setStatus('offline');
				} else if (result.ok) {
					setSnapshot(result.value);
					if (result.value.canManage) rememberPoll('created', pollID, result.value.poll.title);
					if (result.value.voted) rememberPoll('participated', pollID, result.value.poll.title);
					setStatus('ready');
					setError('');
				} else {
					setStatus('missing');
				}
			});
		});
		socket.on('poll:updated', (poll: Poll) => {
			setSnapshot(current => current && { ...current, poll });
		});
		socket.on('poll:expired', () => setStatus('missing'));
		socket.on('disconnect', () => setStatus(current => current === 'missing' ? current : 'offline'));
		socket.on('connect_error', () => setStatus('offline'));
		return () => {
			socketRef.current = undefined;
			socket.removeAllListeners();
			socket.disconnect();
		};
	}, [pollID, creatorMode, resultsOnly, attempt]);

	function act(event: 'poll:vote' | 'poll:manage', value: string) {
		const socket = socketRef.current;
		if (!socket?.connected || pending || status !== 'ready') return;
		setPending(true);
		setError('');
		socket.timeout(5000).emit(event, value, (failure: Error | null, result: Reply<Poll>) => {
			setPending(false);
			if (socketRef.current !== socket) return;
			if (failure) {
				setError('Could not confirm the action. Retry to refresh the poll.');
				setStatus('offline');
			} else if (result.ok) {
				if (event === 'poll:vote') rememberPoll('participated', pollID, result.value.title);
				setSnapshot(current => current && {
					...current, poll: result.value, voted: current.voted || event === 'poll:vote',
				});
			} else if (result.status === 404) {
				setStatus('missing');
			} else {
				setError(result.message);
			}
		});
	}

	async function copyLink() {
		try {
			await navigator.clipboard.writeText(votingLink);
			setCopyStatus('copied');
		} catch {
			setCopyStatus('fallback');
		}
	}

	function submitVote(event: FormEvent) {
		event.preventDefault();
		if (selected) act('poll:vote', selected);
	}

	if (resultsOnly) return (
		<section className="poll-panel">
			<h1>{snapshot?.poll.title ?? 'Poll results'}</h1>
			{status === 'missing' ? <p>This poll is unavailable or has expired.</p>
				: status === 'offline' ? <p role="status">Connection lost. Reconnecting…</p>
				: !snapshot ? <p role="status">Loading results…</p>
				: snapshot.poll.done ? <Results poll={snapshot.poll} />
				: <p>Voting is still open. Final results will appear here when the poll closes.</p>}
		</section>
	);

	if (status === 'missing') return (
		<section className="poll-panel"><h1>Poll unavailable</h1><p>This poll may have expired.</p><a href="/">Make a poll</a></section>
	);

	const poll = snapshot?.poll;
	const canManage = snapshot?.canManage;
	return (
		<section className="poll-panel">
			<h1>{poll?.title ?? 'Make a Poll'}</h1>
			{status === 'loading' && <p role="status">Loading poll…</p>}
			{status === 'offline' && <div className="poll-actions" role="status">
				<p>{error || 'Connection lost. Reconnecting…'}</p>
				<button onClick={() => setAttempt(previous => previous + 1)}>Retry</button>
			</div>}
			{creatorMode && snapshot && !canManage && <p>Creator access is available in the browser that created this poll.</p>}
			{canManage && <div className="poll-actions">
				<button onClick={copyLink}>Copy voting link</button>
				{copyStatus === 'copied' && <p role="status">Link copied</p>}
				{copyStatus === 'fallback' && <label>Copy this link <input readOnly value={votingLink}
					onFocus={event => event.target.select()} /></label>}
				{poll && !poll.done && <div className="poll-row">
					{poll.timerSeconds !== null && poll.deadline === null && (
						<button disabled={status !== 'ready' || pending} onClick={() => act('poll:manage', 'start')}>Start timer</button>
					)}
					{!confirmEnd && <button disabled={status !== 'ready' || pending} onClick={() => setConfirmEnd(true)}>End poll</button>}
				</div>}
				{poll && !poll.done && confirmEnd && <div className="poll-actions" role="group" aria-label="Confirm end poll">
					<p>End voting and show final results to everyone?</p>
					<div className="poll-row">
						<button disabled={pending} onClick={() => setConfirmEnd(false)}>Keep voting open</button>
						<button disabled={status !== 'ready' || pending} onClick={() => act('poll:manage', 'close')}>
							{pending ? 'Ending poll…' : 'Confirm end poll'}
						</button>
					</div>
				</div>}
			</div>}
			{poll && !poll.done && poll.deadline !== null && <Countdown deadline={poll.deadline} />}
			{poll && (poll.done || canManage) && <Results poll={poll} />}
			{poll && !poll.done && !canManage && (snapshot?.voted ? (
				<p role="status">Vote recorded. Final results will appear when the poll closes.</p>
			) : (
				<form onSubmit={submitVote}>
					<fieldset disabled={status !== 'ready' || pending}>
						<legend>Choose an option</legend>
						{poll.votes.map(vote => <label key={vote.id} className="poll-choice">
							<input type="radio" name="vote" value={vote.id} checked={selected === vote.id}
								onChange={() => setSelected(vote.id)} /> {vote.option}
						</label>)}
					</fieldset>
					<button disabled={!selected || status !== 'ready' || pending}>
						{pending ? 'Submitting vote…' : 'Vote'}
					</button>
				</form>
			))}
			{error && status !== 'offline' && <p role="alert">{error}</p>}
		</section>
	);
}
