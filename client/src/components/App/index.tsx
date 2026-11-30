import './App.css';
import { useState } from 'react';
import { CreatePoll } from '../CreatePoll';
import { PollRoom } from './PollRoom';
import { HistoryKind, readHistory } from './history';

const formatDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

function HistoryPanel({ title, kind }: { title: string; kind: HistoryKind }) {
	const entries = readHistory(kind);
	return (
		<section className="poll-panel home-panel" aria-labelledby={kind + '-heading'}>
			<h2 id={kind + '-heading'}>{title}</h2>
			{entries.length === 0 ? <p>No polls yet.</p> : (
				<ul className="poll-list history-list">
					{entries.map(entry => (
						<li className="history-row" key={entry.id}>
							<div>
								<strong>{entry.title}</strong>
								<time dateTime={entry.date}>{formatDate.format(new Date(entry.date))}</time>
							</div>
							<a className="history-visit" href={`/?pollID=${encodeURIComponent(entry.id)}&results=1`}
								aria-label={`Visit results for ${entry.title}`}>Visit</a>
						</li>
					))}
				</ul>
			)}
		</section>
	);
}

export const App = () => {
	const params = new URLSearchParams(window.location.search);
	const pollID = params.get('pollID');
	const [creating, setCreating] = useState(false);

	return (
		<main className="App poll-app">
			{pollID ? (
				<PollRoom pollID={pollID} creatorMode={params.get('creator') === '1'}
					resultsOnly={params.get('results') === '1'} />
			) : creating ? (
				<CreatePoll />
			) : (
				<div className="home-panels">
					<section className="poll-panel home-panel">
						<h1>Make a Poll</h1>
						<p>Create a poll, share a link, and see the votes come in live.</p>
						<button onClick={() => setCreating(true)}>Create a poll</button>
					</section>
					<HistoryPanel title="Polls I Created" kind="created" />
					<HistoryPanel title="Polls I Participated On" kind="participated" />
				</div>
			)}
		</main>
	);
};
