import { TFile, type App } from 'obsidian';
import {
	formatIsoDate,
	normalizeVaultPath,
	upsertFrontmatterField,
	type ArchiveMoveItem,
	type ArchiveUndoBatch,
	type MemoryNoteInput,
} from './engine';

/** Reads all Markdown files in the vault into MemoryNoteInput objects. */
export async function collectMemoryNotes(app: App): Promise<MemoryNoteInput[]> {
	const files = app.vault.getMarkdownFiles();
	const notes: MemoryNoteInput[] = [];
	for (const file of files) {
		const content = await app.vault.cachedRead(file);
		notes.push({
			path: file.path,
			title: file.basename,
			content,
			mtime: file.stat.mtime,
		});
	}
	return notes;
}

/** Collects all existing vault file paths (normalized) for collision-free archive planning. */
export function collectAllVaultPaths(app: App): Set<string> {
	const paths = new Set<string>();
	for (const file of app.vault.getFiles()) {
		paths.add(normalizeVaultPath(file.path));
	}
	return paths;
}

/** Atomically stamps last_verified to today (or provided ISO date) using vault.process. */
export async function verifyNoteToday(
	app: App,
	file: TFile,
	todayIso: string = formatIsoDate(new Date()),
): Promise<string> {
	await app.vault.process(file, (content) =>
		upsertFrontmatterField(content, 'last_verified', todayIso),
	);
	return todayIso;
}

/** Ensures all parent folders for a vault path exist. */
export async function ensureParentFolders(app: App, vaultPath: string): Promise<void> {
	const norm = normalizeVaultPath(vaultPath);
	const parts = norm.split('/');
	if (parts.length <= 1) return;

	let current = '';
	for (let i = 0; i < parts.length - 1; i++) {
		const part = parts[i];
		if (!part) continue;
		current = current === '' ? part : `${current}/${part}`;
		if (!app.vault.getAbstractFileByPath(current)) {
			await app.vault.createFolder(current);
		}
	}
}

/** Atomically creates or overwrites a text file in the vault. */
export async function writeVaultTextFile(
	app: App,
	targetPath: string,
	content: string,
): Promise<TFile> {
	const norm = normalizeVaultPath(targetPath);
	if (norm === '') {
		throw new Error('Output path cannot be empty.');
	}
	await ensureParentFolders(app, norm);
	const existing = app.vault.getAbstractFileByPath(norm);
	if (existing instanceof TFile) {
		await app.vault.process(existing, () => content);
		return existing;
	}
	if (existing) {
		throw new Error(`Target path "${norm}" is an existing folder.`);
	}
	return app.vault.create(norm, content);
}

/** Executes planned archive moves using fileManager.renameFile and returns an undo batch. */
export async function executeArchivePlan(
	app: App,
	moves: ArchiveMoveItem[],
	archiveFolder: string,
): Promise<{ batch: ArchiveUndoBatch; failed: number }> {
	const completed: ArchiveMoveItem[] = [];
	let failed = 0;
	for (const item of moves) {
		const file = app.vault.getAbstractFileByPath(item.fromPath);
		if (!(file instanceof TFile)) {
			failed++;
			continue;
		}
		try {
			await ensureParentFolders(app, item.toPath);
			await app.fileManager.renameFile(file, item.toPath);
			completed.push(item);
		} catch {
			failed++;
		}
	}
	return {
		batch: {
			id: `archive-${Date.now()}`,
			createdAtIso: new Date().toISOString(),
			archiveFolder: normalizeVaultPath(archiveFolder) || 'Archive/Memory',
			moves: completed,
		},
		failed,
	};
}

/** Restores files moved in an archive undo batch back to their original paths. */
export async function undoArchiveBatch(
	app: App,
	batch: ArchiveUndoBatch,
): Promise<{ restored: number; skipped: number }> {
	let restored = 0;
	let skipped = 0;
	for (const item of [...batch.moves].reverse()) {
		const movedFile = app.vault.getAbstractFileByPath(item.toPath);
		const occupant = app.vault.getAbstractFileByPath(item.fromPath);
		if (!(movedFile instanceof TFile) || occupant) {
			skipped++;
			continue;
		}
		await ensureParentFolders(app, item.fromPath);
		await app.fileManager.renameFile(movedFile, item.fromPath);
		restored++;
	}
	return { restored, skipped };
}
