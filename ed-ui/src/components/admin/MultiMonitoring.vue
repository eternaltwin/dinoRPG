<template>
	<DZTable>
		<tr>
			<th>IP</th>
			<th>Compte uniques</th>
			<th>Liste</th>
		</tr>
		<tr v-for="item in list" :key="item.ip">
			<td>{{ item.ip }}</td>
			<td>{{ item.count }}</td>
			<td><DZButton @click="listPLayers(item.ip)">Click</DZButton></td>
		</tr>
	</DZTable>
	<tr class="pagination-controls">
		<button @click="previousPage" :disabled="currentPage === 1" :aria-label="$t('button.previousPage')">
			<img alt="" class="left" src="/src/assets/button/button-back-arrow.webp" />
		</button>
		<button @click="nextPage" :aria-label="$t('button.nextPage')">
			<img alt="" class="right" src="/src/assets/button/button-back-arrow.webp" />
		</button>
	</tr>

	{{ currentIP }}
	<DZTable>
		<tr>
			<th>Select</th>
			<th>Profile</th>
			<th>LastLogin</th>
		</tr>
		<tr v-for="item in multiList" :key="item.id">
			<DZCheckbox :id="item.id" v-model="multipleBan" :value="item.id" lass="build-mode-checkbox" />
			<td><DZUser :user="item"></DZUser></td>
			<td>{{ formatDate(item.lastLogin) }}</td>
		</tr>
	</DZTable>
	<DZButton v-if="currentIP" @click="massBan()">Mass Ban</DZButton>
</template>

<script lang="ts">
import { defineComponent } from 'vue';
import { AdminService } from '../../services';
import { errorHandler } from '../../utils';
import DZTable from '../common/DZTable.vue';
import { IPList, suspectedPlayer } from '@drpg/core/models/admin/IPList';
import DZButton from '../common/DZButton.vue';
import DZUser from '../common/DZUser.vue';
import DZCheckbox from '../common/DZCheckbox.vue';

export default defineComponent({
	name: 'MultiMonitoring',
	components: { DZCheckbox, DZUser, DZButton, DZTable },
	data() {
		return {
			list: [] as IPList[],
			currentIP: '' as string,
			multiList: [] as suspectedPlayer[],
			currentPage: 1 as number,
			multipleBan: [] as string[]
		};
	},
	methods: {
		async listPLayers(ip: string) {
			this.currentIP = ip;
			try {
				this.multiList = await AdminService.listPlayerBehindIp(btoa(ip));
			} catch (e) {
				errorHandler.handle(e, this.$toast);
			}
		},
		previousPage() {
			if (this.currentPage > 0) {
				this.currentPage--;
			}
		},
		nextPage() {
			this.currentPage++;
		},
		async massBan() {
			try {
				this.multiList = await AdminService.massBan(this.multipleBan);
			} catch (e) {
				errorHandler.handle(e, this.$toast);
			}
		}
	},
	async mounted() {
		try {
			this.list = await AdminService.getMultiIPs(this.currentPage);
		} catch (e) {
			errorHandler.handle(e, this.$toast);
		}
	},
	watch: {
		async currentPage() {
			try {
				this.list = await AdminService.getMultiIPs(this.currentPage);
			} catch (e) {
				errorHandler.handle(e, this.$toast);
			}
		}
	}
});
</script>

<style scoped lang="scss"></style>
