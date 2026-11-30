export type HistoryKind = 'created' | 'participated';
type Entry = { id: string; title: string; date: string };

export function readHistory(kind: HistoryKind): Entry[] {
	try {
		const entries: unknown = JSON.parse(localStorage.getItem('poll:history:' + kind) ?? '[]');
		return Array.isArray(entries) ? entries.filter((entry): entry is Entry =>
			entry && typeof entry.id === 'string' && typeof entry.title === 'string' &&
			typeof entry.date === 'string' && Number.isFinite(Date.parse(entry.date))
		) : [];
	} catch {
		return [];
	}
}

export function rememberPoll(kind: HistoryKind, id: string, title: string) {
	try {
		const entries = readHistory(kind);
		if (entries.some(entry => entry.id === id)) return;
		localStorage.setItem('poll:history:' + kind, JSON.stringify([
			{ id, title, date: new Date().toISOString() },
			...entries,
		]));
	} catch {
		// Poll creation and voting can still complete if history storage is full.
	}
}
