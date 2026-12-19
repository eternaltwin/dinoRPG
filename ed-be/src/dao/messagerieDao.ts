import { prisma } from '../prisma.js';

export async function getConversationsWithPlayer(playerId: string) {
	return await prisma.conversation.findMany({
		where: {
			participants: {
				some: {
					playerId: playerId
				}
			}
		},
		select: {
			title: true,
			id: true,
			createdById: true,
			createdBy: {
				select: {
					name: true
				}
			},
			participants: {
				select: {
					playerId: true
				}
			},
			updatedAt: true
		},
		orderBy: [{ updatedAt: 'desc' }]
	});
}

export async function getConversation(conversationId: string) {
	return prisma.conversation.findUniqueOrThrow({
		where: {
			id: conversationId
		},
		select: {
			title: true,
			id: true,
			createdById: true,
			pinnedMessage: true,

			participants: {
				select: {
					player: {
						select: {
							id: true,
							name: true
						}
					},
					playerName: true
				}
			},
			messages: {
				take: 10,
				select: {
					id: true,
					content: true,
					createdAt: true,
					sender: {
						select: {
							id: true,
							name: true
						}
					}
				},
				orderBy: [{ id: 'desc' }]
			},
			updatedAt: true
		}
	});
}

export async function getMoreMessages(conversationId: string, page: number) {
	const skip = (page - 1) * 10;
	const take = 10;

	return prisma.conversation.findUniqueOrThrow({
		where: {
			id: conversationId
		},
		select: {
			participants: {
				select: {
					playerId: true
				}
			},
			messages: {
				skip: skip,
				take: take,
				select: {
					id: true,
					content: true,
					createdAt: true,
					sender: {
						select: {
							id: true,
							name: true
						}
					}
				},
				orderBy: [{ id: 'desc' }]
			}
		}
	});
}
