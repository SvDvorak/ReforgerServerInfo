<template>
    <div class="page">
        <header>
            <h1>{{ status?.server?.name ?? "Reforger Server" }}</h1>
            <span v-if="status" class="status" :class="status.online ? 'up' : 'down'">
                {{ status.online ? "Online" : "Offline" }}
            </span>
        </header>

        <div v-if="status?.server && (status.server.version || status.server.address)" class="info">
            <span v-if="status.server.version">Version {{ status.server.version }}</span>
            <span v-if="status.server.address" class="address">
                <code>{{ status.server.address }}</code>
                <button v-if="canCopy" @click="copyAddress">{{ copied ? "Copied" : "Copy" }}</button>
            </span>
        </div>

        <p v-if="serviceIsDown" class="message">Status service is unreachable!</p>
        <p v-else-if="!status" class="message">Loading…</p>

        <template v-else>
            <p v-if="!status.online" class="message">
                Server is not responding.<br>
                <template v-if="status.lastSeenOnline">Last seen online <b>{{ formatTime(status.lastSeenOnline) }}</b></template>
                <template v-else>Not seen online since the status service started.</template>
            </p>

            <template v-if="status.online || offlinePlayers.length">
                <h2>
                    Players
                    <span v-if="status.online" class="count">
                        {{ onlinePlayers.length }}<span v-if="status.server?.maxPlayers" class="max"> / {{ status.server.maxPlayers }}</span>
                    </span>
                </h2>
                <ul class="players">
                    <li class="columns dim">
                        <span>Player</span>
                        <span>Last 24h</span>
                        <span>Last online</span>
                    </li>
                    <li v-if="status.online && !onlinePlayers.length" class="nobody">Nobody is playing right now</li>
                    <li v-for="(player, index) in onlinePlayers" :key="'online' + index" class="online">
                        <span class="name">{{ player.name }}</span>
                        <span class="dim">{{ formatDuration(player.playedSeconds) }}</span>
                        <span class="when">Online - {{ formatDuration(player.sessionSeconds ?? 0) }}</span>
                    </li>
                    <template v-if="offlinePlayers.length">
                        <li class="separator">Played in the last 24 hours</li>
                        <li v-for="(player, index) in offlinePlayers" :key="'offline' + index" class="offline">
                            <span class="name">{{ player.name }}</span>
                            <span class="dim">{{ formatDuration(player.playedSeconds) }}</span>
                            <span class="dim">{{ formatLogOff(player.loggedOffAt ?? "") }}</span>
                        </li>
                    </template>
                </ul>
            </template>
        </template>

        <footer v-if="status && status.lastUpdated">Updated {{ formatTime(status.lastUpdated) }}</footer>
    </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount } from "vue";
import axios from "axios";
import type { ServerStatus } from "../serverStatus";

const REFRESH_MS = 10000;

const status = ref<ServerStatus | null>(null);
const serviceIsDown = ref(false);
// The clipboard API only exists on https (and localhost)
const canCopy = !!navigator.clipboard;
const copied = ref(false);
// The backend already sorts the players: online ones first
const onlinePlayers = computed(() => status.value?.players.filter(player => player.sessionSeconds !== null) ?? []);
const offlinePlayers = computed(() => status.value?.players.filter(player => player.sessionSeconds === null) ?? []);
let timer: number | undefined;

async function refresh() {
    try {
        const response = await axios.get<ServerStatus>("api/status");
        status.value = response.data;
        serviceIsDown.value = false;
    } catch {
        serviceIsDown.value = true;
    }
}

function formatTime(iso: string): string {
    return new Date(iso).toLocaleString();
}

// Within the last 24 hours, so it's either today or yesterday
function formatLogOff(iso: string): string {
    const date = new Date(iso);
    const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    return date.toDateString() === new Date().toDateString() ? time : `Yesterday ${time}`;
}

async function copyAddress() {
    const address = status.value?.server?.address;
    if (!address)
        return;
    await navigator.clipboard.writeText(address);
    copied.value = true;
    window.setTimeout(() => copied.value = false, 2000);
}

function formatDuration(seconds: number): string {
    const minutes = Math.floor(seconds / 60);
    if (minutes < 1)
        return "<1m";
    if (minutes < 60)
        return `${minutes}m`;
    return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

onMounted(() => {
    refresh();
    timer = window.setInterval(refresh, REFRESH_MS);
});

onBeforeUnmount(() => window.clearInterval(timer));
</script>

<style>
.page {
    max-width: 560px;
    margin: 0 auto;
    background: #14171a;
    border: 1px solid #2f353b;
    border-radius: 10px;
    padding: 24px;
    box-sizing: border-box;
}

header {
    display: flex;
    justify-content: space-between;
    align-items: center;
}

h1 {
    margin: 0;
    font-size: 22px;
    font-weight: 600;
}

h2 {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    margin: 20px 0 8px;
    font-size: 14px;
    font-weight: 600;
    color: #8b949c;
    text-transform: uppercase;
    letter-spacing: .08em;
}

h2 .count {
    color: #e6e8ea;
    font-size: 18px;
}

h2 .max {
    color: #8b949c;
    font-size: 14px;
}

.status {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 5px 12px;
    border-radius: 999px;
    font-size: 13px;
    font-weight: 600;
}

.status::before {
    content: "";
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: currentColor;
}

.status.up {
    color: #5cb85c;
    background: rgba(92, 184, 92, .12);
}

.status.down {
    color: #d9534f;
    background: rgba(217, 83, 79, .12);
}

.players {
    list-style: none;
    margin: 0;
    padding: 0;
    border: 1px solid #2f353b;
    border-radius: 8px;
    overflow: hidden;
}

.players li {
    display: grid;
    grid-template-columns: 1fr 70px 130px;
    gap: 10px;
    align-items: baseline;
    padding: 9px 14px;
    background: #1d2125;
}

.players li + li {
    border-top: 1px solid #2f353b;
}

.players li > span:not(:first-child) {
    text-align: right;
}

.players .dim {
    color: #8b949c;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
}

.players li.columns {
    padding-top: 6px;
    padding-bottom: 6px;
    background: #181b1f;
    font-size: 12px;
}

/* Online players: green dot before the name, session length in green */
.players li.online .name::before {
    content: "";
    display: inline-block;
    width: 7px;
    height: 7px;
    margin-right: 9px;
    border-radius: 50%;
    background: #5cb85c;
    vertical-align: middle;
}

.players li.online .when {
    color: #5cb85c;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
}

/* Players who have left: slightly dimmed, indented to line up with the online names */
.players li.offline .name {
    color: #b9bec3;
    padding-left: 16px;
}

/* Between online players and those who have left */
.players li.separator {
    display: block;
    padding: 4px 14px;
    background: #181b1f;
    color: #6c757d;
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: .08em;
}

.players li.nobody {
    display: block;
    color: #8b949c;
    font-size: 13px;
    text-align: center;
}

.info {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 8px 16px;
    margin-top: 10px;
    color: #8b949c;
    font-size: 13px;
}

.address {
    display: inline-flex;
    align-items: center;
    gap: 8px;
}

.address code {
    color: #e6e8ea;
    font-size: 13px;
}

.address button {
    padding: 3px 10px;
    border: 1px solid #2f353b;
    border-radius: 6px;
    background: #1d2125;
    color: #e6e8ea;
    font: inherit;
    font-size: 12px;
    cursor: pointer;
}

.address button:hover {
    border-color: #4a525a;
}

.players li + li {
    border-top: 1px solid #2f353b;
}

.message {
    margin: 20px 0 0;
    padding: 24px 16px;
    text-align: center;
    color: #8b949c;
    border: 1px dashed #2f353b;
    border-radius: 8px;
}

.message b {
    color: #e6e8ea;
}

footer {
    margin-top: 18px;
    color: #8b949c;
    font-size: 12px;
    text-align: right;
}
</style>
