import { APP_CONFIG, DEFAULT_SEASON_CONFIG } from './config.js';
import { State } from './state.js';
import { updateTelemetryView } from './api.js';
import { renderCompareSidebar, updateRadarChart } from './draft.js';
import { renderMasterRoster } from './roster.js';
import { loadTeamSchedule } from './schedule.js';
import { loadUserAdminTable, initSeasonBuilder, renderAdminScouterPool, loadAdminSentMessages, toggleAdminMessageFields } from './admin.js';
import { renderDynamicMatchForm, renderDynamicPitFields } from './forms.js';
import { updateNextTeamBanner, populateEventTeamDatalist, refreshApplicationData } from './app.js';

export function applyTeamBranding() {
    const cfg = State.seasonConfig || DEFAULT_SEASON_CONFIG;
    const seasonYear = cfg.season || APP_CONFIG.defaultEventYear;
    const gameName = cfg.gameName || '';

    document.getElementById('app-window-title').innerText = `${APP_CONFIG.teamName} ${APP_CONFIG.teamNumber} - ${APP_CONFIG.appTitle}`;
    document.getElementById('auth-team-title').innerText = `${APP_CONFIG.teamName} ${APP_CONFIG.teamNumber}`;
    const qrTeamTitle = document.getElementById('qr-team-title');
    if (qrTeamTitle) qrTeamTitle.innerText = `${APP_CONFIG.teamName} ${APP_CONFIG.teamNumber}`;
    document.getElementById('email').placeholder = `email@${APP_CONFIG.teamName}${APP_CONFIG.teamNumber}.com`;

    document.querySelectorAll('.dynamic-year-form-title').forEach(el => {
        el.innerText = gameName
            ? `${seasonYear} Pit Scouting Form (${gameName})`
            : `${seasonYear} Pit Scouting Form`;
    });

    const seasonBadge = document.getElementById('global-season-display');
    if (seasonBadge) {
        seasonBadge.innerText = `SEASON: ${seasonYear}`;
    }

    const predictorInput = document.getElementById('predictor-team-input');
    if (predictorInput && !predictorInput.value) predictorInput.value = APP_CONFIG.teamNumber;
}

export function showToast(message) {
    try {
        if ("vibrate" in navigator && navigator.userActivation.hasBeenActive) {
            navigator.vibrate([50, 50, 50]);
        }
    } catch (e) { }

    const container = document.getElementById('toast-container');
    const currentToasts = container.getElementsByClassName('toast');

    if (currentToasts.length >= 2) {
        currentToasts[0].classList.add('fade-out');
        setTimeout(() => { if (currentToasts[0] && currentToasts[0].parentNode) currentToasts[0].remove(); }, 300);
    }
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.innerText = message;
    container.appendChild(toast);

    setTimeout(() => {
        toast.classList.add('fade-out');
        setTimeout(() => { if (toast.parentNode) toast.remove(); }, 300);
    }, 3000);
}

export function toggleTheme() {
    const body = document.body;
    const isLight = body.classList.toggle('light-mode');
    localStorage.setItem('wobot_theme', isLight ? 'light' : 'dark');
    document.getElementById('theme-btn').innerText = isLight ? '🌙' : '☀️';

    const themeLink = document.getElementById('tabulator-theme');
    if (isLight) {
        themeLink.href = "https://unpkg.com/tabulator-tables@6.2.1/dist/css/tabulator.min.css";
    } else {
        themeLink.href = "https://unpkg.com/tabulator-tables@6.2.1/dist/css/tabulator_midnight.min.css";
    }
    try {
        if (State.radarChartInstance) updateRadarChart();
    } catch (e) { }
}

export function togglePasswordVisibility() {
    const passField = document.getElementById('password');
    const icon = document.getElementById('toggle-pass');
    if (passField.type === 'password') {
        passField.type = 'text';
        icon.innerText = 'HIDE';
    } else {
        passField.type = 'password';
        icon.innerText = 'SHOW';
    }
}

export function switchView(targetId) {
    State.currentNavContext = targetId;
    document.querySelectorAll('.view-section').forEach(v => v.classList.add('hidden'));
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));

    updateTelemetryView(targetId);

    const activeView = document.getElementById(targetId);
    if (activeView) activeView.classList.remove('hidden');

    let activeBtnId = 'btn-' + targetId.split('-')[1];
    if (targetId === 'view-match-eval') activeBtnId = 'btn-match-eval';
    if (document.getElementById(activeBtnId)) document.getElementById(activeBtnId).classList.add('active');

    if (targetId === 'view-scout') {
        const pitContainer = document.getElementById('dynamic-pit-fields');
        if (pitContainer && pitContainer.innerHTML.trim() === '') {
            renderDynamicPitFields(State.seasonConfig || DEFAULT_SEASON_CONFIG);
        }
        populateEventTeamDatalist();
        updateNextTeamBanner();
    }
    if (targetId === 'view-match-eval') {
        const matchContainer = document.getElementById('dynamic-match-fields');
        if (matchContainer && matchContainer.innerHTML.trim() === '') {
            renderDynamicMatchForm(State.seasonConfig || DEFAULT_SEASON_CONFIG);
        }
    }
    if (targetId === 'view-roster') setTimeout(() => { renderMasterRoster(); }, 50);
    if (targetId === 'view-compare') setTimeout(() => { renderCompareSidebar(); }, 50);
    if (targetId === 'view-pitmap' && window.renderPitMap) {
        setTimeout(() => { window.renderPitMap(); }, 50);
        if (State.isOnline && State.activeEventKey && State.activeEventKey !== 'Pending...') {
            refreshApplicationData({ minIntervalMs: 10000 });
        }
    }

    if (targetId === 'view-schedule') {
        const container = document.getElementById('schedule-container');
        if (container.innerHTML.trim() === '') loadTeamSchedule();
    }
    if (targetId === 'view-admin') {
        switchAdminTab(State.activeAdminTab || 'dispatch');
        initSeasonBuilder();
        renderAdminScouterPool();
        toggleAdminMessageFields();
        loadAdminSentMessages();
    }
}

export function switchAdminTab(tabName) {
    const validTabs = ['dispatch', 'broadcasts', 'season', 'tools'];
    const target = validTabs.includes(tabName) ? tabName : 'dispatch';
    State.activeAdminTab = target;

    document.querySelectorAll('#view-admin .admin-tab-pane').forEach(el => el.classList.add('hidden'));
    document.querySelectorAll('#view-admin .admin-subnav .sub-nav-btn').forEach(btn => btn.classList.remove('active'));

    document.getElementById(`admin-tab-${target}`)?.classList.remove('hidden');
    document.getElementById(`admin-tab-btn-${target}`)?.classList.add('active');

    if (target === 'dispatch') {
        renderAdminScouterPool();
    } else if (target === 'broadcasts') {
        toggleAdminMessageFields();
        loadAdminSentMessages();
    } else if (target === 'season') {
        initSeasonBuilder();
    } else if (target === 'tools' && State.currentUserRole === 'owner') {
        loadUserAdminTable();
        setTimeout(() => {
            if (State.adminTableInstance) State.adminTableInstance.redraw(true);
        }, 50);
    }
}

export function switchDetailTab(tabName) {
    document.getElementById('detail-overview-tab').classList.add('hidden');
    document.getElementById('detail-matches-tab').classList.add('hidden');
    document.getElementById('tab-overview-btn').classList.remove('active');
    document.getElementById('tab-matches-btn').classList.remove('active');

    if (tabName === 'overview') {
        document.getElementById('detail-overview-tab').classList.remove('hidden');
        document.getElementById('tab-overview-btn').classList.add('active');
    } else if (tabName === 'matches') {
        document.getElementById('detail-matches-tab').classList.remove('hidden');
        document.getElementById('tab-matches-btn').classList.add('active');
        setTimeout(() => { if (State.matchTableInstance) State.matchTableInstance.redraw(true); }, 50);
    }
}
