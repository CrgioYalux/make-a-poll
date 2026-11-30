import './App.css';
import { useState } from 'react';
import { CreatePoll } from '../CreatePoll';
import { PollRoom } from './PollRoom';

export const App = () => {
	const params = new URLSearchParams(window.location.search);
	const pollID = params.get('pollID');
	const [creating, setCreating] = useState(false);

	return (
		<main className="App poll-app">
			{pollID ? (
				<PollRoom pollID={pollID} creatorMode={params.get('creator') === '1'} />
			) : creating ? (
				<CreatePoll />
			) : (
				<section className="poll-panel">
					<h1>Make a Poll</h1>
					<p>Create a poll, share a link, and see the votes come in live.</p>
					<button onClick={() => setCreating(true)}>Create a poll</button>
				</section>
			)}
		</main>
	);
};
