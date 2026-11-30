import { FormEvent, useState } from 'react';
import { rememberPoll } from '../App/history';

export const CreatePoll = () => {
	const [title, setTitle] = useState('');
	const [option, setOption] = useState('');
	const [options, setOptions] = useState<string[]>([]);
	const [optionError, setOptionError] = useState('');
	const [timed, setTimed] = useState(false);
	const [minutes, setMinutes] = useState(5);
	const [seconds, setSeconds] = useState(0);
	const [pending, setPending] = useState(false);
	const [error, setError] = useState('');
	const timerSeconds = timed ? minutes * 60 + seconds : null;
	const validTimer = timerSeconds === null || (
		Number.isInteger(minutes) && minutes >= 0 &&
		Number.isInteger(seconds) && seconds >= 0 && seconds < 60 &&
		timerSeconds >= 1 && timerSeconds <= 3600
	);

	function addOption(event: FormEvent) {
		event.preventDefault();
		const label = option.trim();
		if (!label) return setOptionError('Enter an option.');
		if (options.some(existing => existing.toLowerCase() === label.toLowerCase())) {
			return setOptionError('That option is already on the list.');
		}
		if (options.length >= 10) return setOptionError('A poll can have up to 10 options.');
		setOptions([...options, label]);
		setOption('');
		setOptionError('');
	}

	async function createPoll() {
		if (!title.trim() || options.length < 2 || !validTimer || pending) return;
		setPending(true);
		setError('');
		try {
			const response = await fetch('/polls', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ title, options, timerSeconds }),
				signal: AbortSignal.timeout(8000),
			});
			if (response.status === 429 || response.status === 503) {
				const { message } = await response.json();
				setError(message);
				setPending(false);
				return;
			}
			if (!response.ok) throw new Error('Create request failed');
			const { pollID, creatorToken } = await response.json();
			localStorage.setItem(`poll:creator:${pollID}`, creatorToken);
			rememberPoll('created', pollID, title.trim());
			window.location.assign(`/?pollID=${pollID}&creator=1`);
		} catch {
			setError('Could not create the poll. Check your connection and retry.');
			setPending(false);
		}
	}

	return (
		<section className="poll-panel">
			<h1>Create a poll</h1>
			<label htmlFor="poll-question">Question</label>
			<input id="poll-question" maxLength={120} value={title}
				onChange={event => setTitle(event.target.value)} />
			<form onSubmit={addOption}>
				<label htmlFor="poll-option">Add an option</label>
				<div className="poll-row">
					<input id="poll-option" maxLength={80} value={option}
						onChange={event => setOption(event.target.value)} />
					<button type="submit">Add</button>
				</div>
				{optionError && <p role="alert">{optionError}</p>}
			</form>
			{options.length > 0 && <ul className="poll-list">
				{options.map(label => (
					<li key={label} className="poll-row">
						<span>{label}</span>
						<button aria-label={`Remove ${label}`} onClick={() => {
							setOptions(options.filter(existing => existing !== label));
							setOptionError('');
						}}>Remove</button>
					</li>
				))}
			</ul>}
			<p>Add at least two options.</p>
			<label><input type="checkbox" checked={timed} onChange={event => setTimed(event.target.checked)} /> Use a timer</label>
			{timed && <div className="poll-row">
				<label>Minutes <input type="number" min={0} max={60} value={minutes}
					onChange={event => setMinutes(Number(event.target.value))} /></label>
				<label>Seconds <input type="number" min={0} max={59} value={seconds}
					onChange={event => setSeconds(Number(event.target.value))} /></label>
			</div>}
			{!validTimer && <p role="alert">Choose a duration from 1 second to 1 hour.</p>}
			{error && <p role="alert">{error}</p>}
			<button disabled={pending || !title.trim() || options.length < 2 || !validTimer}
				onClick={createPoll}>{pending ? 'Creating…' : error ? 'Retry' : 'Create poll'}</button>
		</section>
	);
};
