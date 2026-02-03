const express = require('express');
const admin = require('firebase-admin');
const cors = require('cors');
const bodyParser = require('body-parser');

const app = express();
const PORT = 3000;

app.use(cors());
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));

// Initialize Firebase Admin SDK
const serviceAccount = require('./serviceAccountKey.json');

admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
});

console.log('✅ Firebase Admin SDK initialized successfully!');

// ==========================================
// IN-MEMORY NOTIFICATION STORAGE (Replace with DB in production)
// ==========================================
const notificationStore = new Map(); // userId -> notifications array

// Helper to get user notifications
function getUserNotifications(userId) {
    if (!notificationStore.has(userId)) {
        notificationStore.set(userId, []);
    }
    return notificationStore.get(userId);
}

// Helper to club notifications by category
function clubNotifications(notifications) {
    // Group by category
    const grouped = notifications.reduce((acc, notif) => {
        const category = notif.category || 'general';
        if (!acc[category]) {
            acc[category] = [];
        }
        acc[category].push(notif);
        return acc;
    }, {});

    const result = [];

    for (const [category, notifs] of Object.entries(grouped)) {
        if (notifs.length === 1) {
            // Single notification - return as is
            result.push(notifs[0]);
        } else {
            // Multiple notifications - club them
            const latest = notifs[notifs.length - 1];

            // Prepare data object with all values as strings
            const clubbedNotificationsList = notifs.map(n => ({
                id: n.id,
                title: n.title,
                body: n.body,
            }));

            result.push({
                id: `clubbed_${category}_${Date.now()}`,
                title: `${notifs.length} new ${category} notifications`,
                body: latest.body,
                category: category,
                timestamp: latest.timestamp,
                isRead: false,
                clubbed: true,
                clubbedCount: notifs.length,
                clubbedIds: notifs.map(n => n.id),
                data: {
                    ...latest.data,
                    category: category,
                    screen: "NotificationList",
                    // Convert array to JSON string for Notifee compatibility
                    notificationIds: JSON.stringify(notifs.map(n => n.id)),
                    clubbedNotifications: JSON.stringify(clubbedNotificationsList),
                },
            });
        }
    }

    return result;
}

// ==========================================
// ROUTE 1: Send Notification to Single Device
// ==========================================
app.post('/send-notification', async (req, res) => {
    const { token, title, body, data } = req.body;

    if (!token) {
        return res.status(400).json({
            success: false,
            error: 'FCM token is required',
        });
    }

    const message = {
        notification: {
            title: title || 'Default Title',
            body: body || 'Default notification body',
        },
        data: data || {
            click_action: 'FLUTTER_NOTIFICATION_CLICK',
            custom_key: 'custom_value',
        },
        token: token,
    };

    try {
        const response = await admin.messaging().send(message);
        console.log('✅ Successfully sent message:', response);

        res.status(200).json({
            success: true,
            message: 'Notification sent successfully',
            messageId: response,
        });
    } catch (error) {
        console.error('❌ Error sending message:', error);

        res.status(500).json({
            success: false,
            error: error.message,
        });
    }
});

// ==========================================
// Send Silent Wake-Up Notification
// ==========================================
app.post('/send-silent-notification', async (req, res) => {
    const { token, messageId, customData } = req.body;

    if (!token) {
        return res.status(400).json({
            success: false,
            error: 'FCM token is required',
        });
    }

    const message = {
        data: {
            type: 'silent_wake_up',
            messageId: messageId || Date.now().toString(),
            timestamp: new Date().toISOString(),
            action: 'fetch_notification_data',
            ...customData,
        },
        token: token,
        android: {
            priority: 'high',
        },
        apns: {
            headers: {
                'apns-priority': '5',
                'apns-push-type': 'background',
            },
            payload: {
                aps: {
                    contentAvailable: true,
                },
            },
        },
    };

    try {
        const response = await admin.messaging().send(message);
        console.log('✅ Silent notification sent successfully:', response);

        res.status(200).json({
            success: true,
            message: 'Silent wake-up notification sent',
            messageId: response,
        });
    } catch (error) {
        console.error('❌ Error sending silent notification:', error);

        res.status(500).json({
            success: false,
            error: error.message,
        });
    }
});

// ==========================================
// ENHANCED: Fetch Notification Data with Clubbing
// Called by app after silent wake-up
// ==========================================
app.post('/fetch-notification-data', async (req, res) => {
    const { messageId, userId, deviceToken } = req.body;

    console.log('📱 App requested notification data:', { messageId, userId });

    const userNotifs = getUserNotifications(userId);

    // Get only unread notifications
    const unreadNotifs = userNotifs.filter(n => !n.isRead);

    // Club notifications by category
    const clubbedNotifications = clubNotifications(unreadNotifs);

    // Add timestamps in readable format
    const notificationsWithTime = clubbedNotifications.map(notif => ({
        ...notif,
        timestamp: notif.timestamp || new Date().toISOString(),
    }));

    res.status(200).json({
        success: true,
        notifications: notificationsWithTime,
        totalUnread: unreadNotifs.length,
    });
});

// ==========================================
// Mark Notifications as Read
// ==========================================
app.post('/mark-as-read', async (req, res) => {
    const { userId, notificationIds } = req.body;

    if (!userId || !notificationIds || !Array.isArray(notificationIds)) {
        return res.status(400).json({
            success: false,
            error: 'userId and notificationIds array are required',
        });
    }

    const userNotifs = getUserNotifications(userId);
    let markedCount = 0;

    notificationIds.forEach(id => {
        const notif = userNotifs.find(n => n.id === id);
        if (notif && !notif.isRead) {
            notif.isRead = true;
            notif.readAt = new Date().toISOString();
            markedCount++;
        }
    });

    console.log(`✅ Marked ${markedCount} notifications as read for user ${userId}`);

    res.status(200).json({
        success: true,
        markedCount: markedCount,
        message: `${markedCount} notifications marked as read`,
    });
});

// ==========================================
// Mark All Notifications as Read
// ==========================================
app.post('/mark-all-as-read', async (req, res) => {
    const { userId } = req.body;

    if (!userId) {
        return res.status(400).json({
            success: false,
            error: 'userId is required',
        });
    }

    const userNotifs = getUserNotifications(userId);
    let markedCount = 0;

    userNotifs.forEach(notif => {
        if (!notif.isRead) {
            notif.isRead = true;
            notif.readAt = new Date().toISOString();
            markedCount++;
        }
    });

    console.log(`✅ Marked all ${markedCount} notifications as read for user ${userId}`);

    res.status(200).json({
        success: true,
        markedCount: markedCount,
        message: `All ${markedCount} notifications marked as read`,
    });
});

// ==========================================
// Get Unread Count
// ==========================================
app.post('/get-unread-count', async (req, res) => {
    const { userId } = req.body;

    if (!userId) {
        return res.status(400).json({
            success: false,
            error: 'userId is required',
        });
    }

    const userNotifs = getUserNotifications(userId);
    const unreadCount = userNotifs.filter(n => !n.isRead).length;

    res.status(200).json({
        success: true,
        unreadCount: unreadCount,
    });
});

// ==========================================
// Trigger Silent Push (Test Helper)
// ==========================================
app.post('/trigger-silent-push', async (req, res) => {
    const { token, title, body, data, userId, category } = req.body;

    if (!token) {
        return res.status(400).json({
            success: false,
            error: 'FCM token is required',
        });
    }

    const messageId = `msg_${Date.now()}`;
    const notificationId = `notif_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const timestamp = new Date().toISOString();

    // Store notification in server
    if (userId) {
        const userNotifs = getUserNotifications(userId);
        userNotifs.push({
            id: notificationId,
            title: title || 'New Notification',
            body: body || 'You have a new notification',
            category: category || 'general',
            timestamp: timestamp,
            isRead: false,
            data: data || {},
        });

        console.log(`📦 Stored notification for user ${userId}:`, notificationId);
    }

    // Send silent push to wake the app
    const message = {
        data: {
            type: 'silent_wake_up',
            messageId: messageId,
            timestamp: timestamp,
            action: 'fetch_notification_data',
        },
        token: token,
        android: {
            priority: 'high',
        },
        apns: {
            headers: {
                'apns-priority': '5',
                'apns-push-type': 'background',
            },
            payload: {
                aps: {
                    contentAvailable: true,
                },
            },
        },
    };

    try {
        const response = await admin.messaging().send(message);
        console.log('✅ Silent push triggered successfully:', response);

        res.status(200).json({
            success: true,
            message: 'Silent push notification triggered',
            messageId: messageId,
            notificationId: notificationId,
            fcmResponse: response,
            info: 'App will wake up, fetch data, and show notification in notification bar',
        });
    } catch (error) {
        console.error('❌ Error triggering silent push:', error);

        res.status(500).json({
            success: false,
            error: error.message,
        });
    }
});

// Health Check
app.get('/', (req, res) => {
    res.json({
        status: 'Server is running',
        message: 'FCM Silent Notification Server with Read/Unread & Clubbing',
        endpoints: [
            'POST /send-notification',
            'POST /send-silent-notification',
            'POST /fetch-notification-data (with clubbing & timestamps)',
            'POST /mark-as-read',
            'POST /mark-all-as-read',
            'POST /get-unread-count',
            'POST /trigger-silent-push',
        ],
    });
});

app.listen(PORT, () => {
    console.log(`🚀 Server is running on http://localhost:${PORT}`);
});