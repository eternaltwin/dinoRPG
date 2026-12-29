import { Player, Prisma } from '@drpg/prisma';
import { prisma } from '../prisma.js';
import { ExpectedError } from '@drpg/core/utils/ExpectedError';

export const createNews = async (allText: Prisma.NewsCreateInput) => {
	const data = await prisma.news.create({
		data: allText
	});
	return data;
};

export const getAllNewsFromDB = async () => {
	const data = await prisma.news.findMany({
		select: {
			id: true,
			title: true
		},
		orderBy: {
			id: 'desc'
		}
	});
	return data;
};

export const getNewsDetails = async (id: number) => {
	const data = await prisma.news.findUnique({
		select: {
			id: true,
			title: true,
			createdDate: true,
			updatedDate: true,
			englishTitle: true,
			englishText: true,
			frenchTitle: true,
			frenchText: true,
			germanTitle: true,
			germanText: true,
			spanishTitle: true,
			spanishText: true,
			image: true,
			type: true
			// poll: true // TODO
		},
		where: { id }
	});
	return data;
};

export const getBatchOfNews = async (page: number, player: Pick<Player, 'lang' | 'id'> | undefined) => {
	const lang = player?.lang ?? 'fr';
	let buff;

	switch (lang) {
		case 'fr':
			buff = await prisma.news.findMany({
				take: 10,
				skip: 10 * page - 10,
				orderBy: {
					createdDate: 'desc'
				},
				select: {
					id: true,
					title: true,
					type: true,
					frenchText: true,
					frenchTitle: true,
					createdDate: true,
					poll: {
						select: {
							id: true,
							isActive: true,
							options: {
								select: {
									optionText: true,
									labels: true,
									id: true
								}
							},
							votes: {
								select: {
									playerId: true,
									pollOptionId: true
								}
							},
							endDate: true
						}
					},
					likedBy: {
						select: {
							playerId: true
						}
					}
				}
			});
			return buff.map(n => {
				if (n.poll && n.poll.isActive) {
					n.poll.votes = n.poll.votes.filter(v => v.playerId === player?.id);
				}
				return {
					id: n.id,
					createdDate: n.createdDate,
					type: n.type,
					title: n.frenchTitle,
					text: n.frenchText,
					poll: n.poll,
					likes: n.likedBy.length,
					likedByMe: n.likedBy.some(l => l.playerId === player?.id) ?? false
				};
			});
		case 'en':
			buff = await prisma.news.findMany({
				take: 10,
				skip: 10 * page - 10,
				orderBy: {
					createdDate: 'desc'
				},
				select: {
					id: true,
					title: true,
					type: true,
					englishText: true,
					englishTitle: true,
					createdDate: true,
					poll: {
						select: {
							id: true,
							isActive: true,
							options: {
								select: {
									optionText: true,
									labels: true,
									id: true
								}
							},
							votes: {
								select: {
									playerId: true,
									pollOptionId: true
								}
							},
							endDate: true
						}
					},
					likedBy: {
						select: {
							playerId: true
						}
					}
				}
			});
			return buff.map(n => {
				if (n.poll && n.poll.isActive) {
					n.poll.votes = n.poll.votes.filter(v => v.playerId === player?.id);
				}
				return {
					id: n.id,
					createdDate: n.createdDate,
					type: n.type,
					title: n.englishTitle,
					text: n.englishText,
					poll: n.poll,
					likes: n.likedBy.length,
					likedByMe: n.likedBy.some(l => l.playerId === player?.id) ?? false
				};
			});
		case 'es':
			buff = await prisma.news.findMany({
				take: 10,
				skip: 10 * page - 10,
				orderBy: {
					createdDate: 'desc'
				},
				select: {
					id: true,
					title: true,
					type: true,
					spanishText: true,
					spanishTitle: true,
					createdDate: true,
					poll: {
						select: {
							id: true,
							isActive: true,
							options: {
								select: {
									optionText: true,
									labels: true,
									id: true
								}
							},
							votes: {
								select: {
									playerId: true,
									pollOptionId: true
								}
							},
							endDate: true
						}
					},
					likedBy: {
						select: {
							playerId: true
						}
					}
				}
			});
			return buff.map(n => {
				if (n.poll && n.poll.isActive) {
					n.poll.votes = n.poll.votes.filter(v => v.playerId === player?.id);
				}
				return {
					id: n.id,
					type: n.type,
					createdDate: n.createdDate,
					title: n.spanishTitle,
					text: n.spanishText,
					poll: n.poll,
					likes: n.likedBy.length,
					likedByMe: n.likedBy.some(l => l.playerId === player?.id) ?? false
				};
			});
		case 'de':
			buff = await prisma.news.findMany({
				take: 10,
				skip: 10 * page - 10,
				orderBy: {
					createdDate: 'desc'
				},
				select: {
					id: true,
					title: true,
					type: true,
					germanText: true,
					germanTitle: true,
					createdDate: true,
					poll: {
						select: {
							id: true,
							isActive: true,
							options: {
								select: {
									optionText: true,
									labels: true,
									id: true
								}
							},
							votes: {
								select: {
									playerId: true,
									pollOptionId: true
								}
							},
							endDate: true
						}
					},
					likedBy: {
						select: {
							playerId: true
						}
					}
				}
			});
			return buff.map(n => {
				if (n.poll && n.poll.isActive) {
					n.poll.votes = n.poll.votes.filter(v => v.playerId === player?.id);
				}
				return {
					id: n.id,
					type: n.type,
					createdDate: n.createdDate,
					title: n.germanTitle,
					text: n.germanText,
					poll: n.poll,
					likes: n.likedBy.length,
					likedByMe: n.likedBy.some(l => l.playerId === player?.id) ?? false
				};
			});
		default:
			buff = await prisma.news.findMany({
				take: 10,
				skip: 10 * page - 10,
				orderBy: {
					createdDate: 'desc'
				},
				select: {
					id: true,
					title: true,
					type: true,
					frenchText: true,
					frenchTitle: true,
					createdDate: true,
					poll: {
						select: {
							id: true,
							isActive: true,
							options: {
								select: {
									optionText: true,
									labels: true,
									id: true
								}
							},
							votes: {
								select: {
									playerId: true,
									pollOptionId: true
								}
							}
						}
					},
					likedBy: {
						select: {
							playerId: true
						}
					}
				}
			});
			return buff.map(n => {
				if (n.poll && n.poll.isActive) {
					n.poll.votes = n.poll.votes.filter(v => v.playerId === player?.id);
				}
				return {
					id: n.id,
					type: n.type,
					createdDate: n.createdDate,
					title: n.frenchTitle,
					text: n.frenchText,
					poll: n.poll,
					likes: n.likedBy.length,
					likedByMe: n.likedBy.some(l => l.playerId === player?.id) ?? false
				};
			});
	}
};

export const updateAnyNews = async (id: number, newObject: Prisma.NewsUpdateInput) => {
	await prisma.news.updateMany({
		where: { id },
		data: newObject
	});
};

export const deleteAnyNews = async (id: number) => {
	await prisma.news.delete({
		where: { id }
	});
};

export const getNewsIllus = async (id: number) => {
	const news = await prisma.news.findUnique({
		where: { id },
		select: { image: true }
	});

	if (!news) throw new ExpectedError('News not found');

	return news;
};

export const getNewsDate = async (id: number) => {
	const news = await prisma.news.findUnique({
		where: { id },
		select: { createdDate: true }
	});

	if (!news) throw new ExpectedError('News not found');

	return news;
};

// Checks if the player has already liked the news
export const hasPlayerLikedNews = async (newsId: number, playerId: string) => {
	return prisma.newsLike.findUnique({
		where: { newsId_playerId: { newsId, playerId } }
	});
};

const countLikes = (newsId: number) => prisma.newsLike.count({ where: { newsId } });

// Creates a like
export const likeNews = async (newsId: number, playerId: string) => {
	await prisma.$transaction([
		prisma.newsUnlike.deleteMany({ where: { newsId, playerId } }),
		prisma.newsLike.create({ data: { newsId, playerId } })
	]);
	return { newsId, likes: await countLikes(newsId), likedByMe: true };
};

// Removes a like. Eternaltwin has to know it, or it would give the like back.
export const unlikeNews = async (newsId: number, playerId: string) => {
	await prisma.$transaction([
		prisma.newsLike.deleteMany({ where: { newsId, playerId } }),
		prisma.newsUnlike.createMany({ data: { newsId, playerId }, skipDuplicates: true })
	]);
	return { newsId, likes: await countLikes(newsId), likedByMe: false };
};

/** What Eternaltwin does not know yet about the likes of a news. */
export type NewsLikeChanges = {
	id: number;
	likedBy: { playerId: string; createdAt: Date }[];
	unlikedBy: { playerId: string }[];
};

/**
 * The likes to synchronize with Eternaltwin, latest news first.
 *
 * @param latest - Only this number of news, and those with a change. All of them without it.
 */
export const getNewsLikeChanges = async (latest?: number): Promise<NewsLikeChanges[]> => {
	const select = {
		id: true,
		likedBy: { where: { synced: false }, select: { playerId: true, createdAt: true } },
		unlikedBy: { select: { playerId: true } }
	};
	const orderBy = { id: 'desc' } as const;
	if (latest === undefined) return prisma.news.findMany({ select, orderBy });
	const news = await prisma.news.findMany({ select, orderBy, take: latest });
	const changed = await prisma.news.findMany({
		where: {
			id: { notIn: news.map(({ id }) => id) },
			OR: [{ likedBy: { some: { synced: false } } }, { unlikedBy: { some: {} } }]
		},
		select,
		orderBy
	});
	return [...news, ...changed];
};

/**
 * Take the likes of a news from Eternaltwin.
 *
 * What the players did in the game meanwhile is kept, and sent the next time. So are the likes that Eternaltwin
 * never had, as those of the players it does not know.
 *
 * @param unliked - The likes taken back that Eternaltwin was just told about.
 * @param playerIds - Everybody who likes the news on Eternaltwin.
 */
export const applyNewsLikes = async (newsId: number, unliked: string[], playerIds: string[]): Promise<void> => {
	await prisma.$transaction(async tx => {
		await tx.newsUnlike.deleteMany({ where: { newsId, playerId: { in: unliked } } });
		await tx.newsLike.deleteMany({ where: { newsId, synced: true, playerId: { notIn: playerIds } } });
		await tx.newsLike.updateMany({
			where: { newsId, synced: false, playerId: { in: playerIds } },
			data: { synced: true }
		});
		const [news, liked, waiting] = await Promise.all([
			tx.news.count({ where: { id: newsId } }),
			tx.newsLike.findMany({ where: { newsId }, select: { playerId: true } }),
			tx.newsUnlike.findMany({ where: { newsId }, select: { playerId: true } })
		]);
		const known = new Set([...liked, ...waiting].map(({ playerId }) => playerId));
		const missing = playerIds.filter(id => !known.has(id));
		// The news may have been deleted meanwhile.
		if (news === 0 || missing.length === 0) return;
		const players = await tx.player.findMany({ where: { id: { in: missing } }, select: { id: true } });
		await tx.newsLike.createMany({
			data: players.map(({ id }) => ({ newsId, playerId: id, synced: true })),
			skipDuplicates: true
		});
	});
};
