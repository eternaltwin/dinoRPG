import { http } from '../utils/index.js';
import { FullThread, Message, ThreadsBasic } from '@drpg/core/models/messagerie/threadsBasic';

/** The conversations from before the messages of Eternaltwin: they can only be read. */
export const MessagerieService = {
	async getThread(threadId: string): Promise<FullThread> {
		const res = await http().get(`/messagerie/getThread/${threadId}`);
		return res.data;
	},
	async getThreads(): Promise<ThreadsBasic[]> {
		const res = await http().get(`/messagerie/getThreads`);
		return res.data;
	},
	async loadMessages(threadId: string, page: number): Promise<{ messages: Message[] }> {
		const res = await http().get(`/messagerie/loadThread/${threadId}/${page}`);
		return res.data;
	}
};
