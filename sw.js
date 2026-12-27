self.addEventListener('install', () => {
    self.skipWaiting();
});

self.addEventListener('activate', (event) => {
    event.waitUntil(self.clients.claim());
});

self.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    }
});

self.addEventListener('push', (event) => {
    let payload = {
        title: 'WOBOT Scouting Alert',
        body: 'New update from your scouting admin.',
        urgent: false,
        tag: 'wobot-push',
        url: './index.html'
    };

    try {
        if (event.data) {
            const parsed = event.data.json();
            payload = { ...payload, ...parsed };
        }
    } catch (e) {
        if (event.data) {
            payload.body = event.data.text();
        }
    }

    const options = {
        body: payload.body || '',
        icon: './icons/icon-192.png',
        badge: './icons/icon-192.png',
        tag: payload.tag || 'wobot-push',
        renotify: Boolean(payload.urgent),
        requireInteraction: Boolean(payload.urgent),
        vibrate: payload.urgent ? [250, 100, 250, 100, 250] : [100, 50, 100],
        data: {
            url: payload.url || './index.html'
        }
    };

    event.waitUntil(
        self.registration.showNotification(payload.title || 'WOBOT Alert', options)
    );
});

self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    const targetUrl = event.notification.data?.url || './index.html';

    event.waitUntil(
        self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
            for (const client of clientList) {
                if ('focus' in client) {
                    return client.focus();
                }
            }
            if (self.clients.openWindow) {
                return self.clients.openWindow(targetUrl);
            }
            return undefined;
        })
    );
});
