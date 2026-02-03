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
// EXISTING ENDPOINTS (keep your previous ones)
// ==========================================
// ... your existing /send-notification endpoints ...

// ==========================================
// ROUTE 1: Send Notification to Single or Multiple Devices
// ==========================================
app.post('/send-notification', async (req, res) => {
    const { token, tokens, title, body, data } = req.body;

    // Handle both single token and multiple tokens
    let fcmTokens = [];

    if (tokens && Array.isArray(tokens)) {
        // Multiple tokens provided as array
        fcmTokens = tokens.filter(t => t && t.trim() !== '');
    } else if (token) {
        // Single token provided
        fcmTokens = [token];
    } else {
        return res.status(400).json({
            success: false,
            error: 'At least one FCM token is required (provide "token" or "tokens" array)',
        });
    }

    if (fcmTokens.length === 0) {
        return res.status(400).json({
            success: false,
            error: 'No valid FCM tokens provided',
        });
    }

    // Construct the message payload
    const messagePayload = {
        notification: {
            title: title || 'Default Title',
            body: body || 'Default notification body',
        },
        data: data || {
            click_action: 'FLUTTER_NOTIFICATION_CLICK',
            custom_key: 'custom_value',
        },
    };

    try {
        if (fcmTokens.length === 1) {
            // Send to single device
            const message = {
                ...messagePayload,
                token: fcmTokens[0],
            };

            const response = await admin.messaging().send(message);
            console.log('✅ Successfully sent message to 1 device:', response);

            res.status(200).json({
                success: true,
                message: 'Notification sent successfully',
                messageId: response,
                totalSent: 1,
            });
        } else {
            // Send to multiple devices using multicast
            const message = {
                ...messagePayload,
                tokens: fcmTokens,
            };

            const response = await admin.messaging().sendEachForMulticast(message);
            console.log(`✅ Successfully sent message to ${response.successCount}/${fcmTokens.length} devices`);

            // Collect details about failures
            const failedTokens = [];
            response.responses.forEach((resp, idx) => {
                if (!resp.success) {
                    failedTokens.push({
                        token: fcmTokens[idx],
                        error: resp.error.message,
                    });
                }
            });

            res.status(200).json({
                success: true,
                message: `Notification sent to ${response.successCount} out of ${fcmTokens.length} devices`,
                successCount: response.successCount,
                failureCount: response.failureCount,
                totalDevices: fcmTokens.length,
                failedTokens: failedTokens.length > 0 ? failedTokens : undefined,
            });
        }
    } catch (error) {
        console.error('❌ Error sending message:', error);

        res.status(500).json({
            success: false,
            error: error.message,
        });
    }
});


// ==========================================
// NEW ENDPOINT 1: Send Silent Wake-Up Notification
// ==========================================
app.post('/send-silent-notification', async (req, res) => {
    const { token, messageId, customData } = req.body;

    if (!token) {
        return res.status(400).json({
            success: false,
            error: 'FCM token is required',
        });
    }

    // This is a DATA-ONLY message (no notification field)
    // It will wake up the app silently in the background
    const message = {
        data: {
            type: 'silent_wake_up',
            messageId: messageId || Date.now().toString(),
            timestamp: new Date().toISOString(),
            action: 'fetch_notification_data',
            ...customData, // Any additional custom data
        },
        token: token,
        // CRITICAL: These settings are required for silent notifications
        android: {
            priority: 'high', // Required for Android to wake app
        },
        apns: {
            headers: {
                'apns-priority': '5', // 5 = low priority for silent notification
                'apns-push-type': 'background',
            },
            payload: {
                aps: {
                    contentAvailable: true, // Required for iOS to wake app
                    // NO alert, sound, or badge - this makes it silent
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
// NEW ENDPOINT 2: Fetch Notification Data
// This endpoint is called by the app after being woken up
// ==========================================
app.post('/fetch-notification-data', async (req, res) => {
    const { messageId, userId, deviceToken } = req.body;

    console.log('📱 App requested notification data:', { messageId, userId });

    // Here you would typically:
    // 1. Query your database for pending notifications for this user
    // 2. Check if this specific messageId has data to send
    // 3. Return the notification content

    // For demo purposes, returning mock data:
    const notificationData = {
        success: true,
        notifications: [
            {
                id: messageId || '1',
                title: 'New Message from Server!',
                body: 'This notification was fetched from the server after silent wake-up.',
                priority: 'high',
                timestamp: new Date().toISOString(),
                data: {
                    screen: 'ChatScreen',
                    chatId: '12345',
                    senderId: 'user_456',
                },
            },
            // You can return multiple notifications
            {
                id: '2',
                title: 'Another Update',
                body: 'You have 3 new updates waiting.',
                priority: 'medium',
                data: {
                    screen: 'UpdatesScreen',
                },
            },
        ],
    };

    // Simulate some processing delay
    setTimeout(() => {
        res.status(200).json(notificationData);
    }, 500);
});

// ==========================================
// NEW ENDPOINT 3: Trigger Silent Notification (Test Helper)
// Combines both steps for easy testing
// ==========================================
app.post('/trigger-silent-push', async (req, res) => {
    const { token, title, body, data } = req.body;

    if (!token) {
        return res.status(400).json({
            success: false,
            error: 'FCM token is required',
        });
    }

    const messageId = `msg_${Date.now()}`;

    // Send silent notification to wake the app
    const message = {
        data: {
            type: 'silent_wake_up',
            messageId: messageId,
            timestamp: new Date().toISOString(),
            action: 'fetch_notification_data',
            // Include a hint about what notification is waiting
            notificationHint: title || 'You have a new notification',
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
            fcmResponse: response,
            info: 'App will wake up and call /fetch-notification-data endpoint',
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
        message: 'FCM Silent Notification Server',
        endpoints: [
            'POST /send-notification',
            'POST /send-silent-notification (Wake app silently)',
            'POST /fetch-notification-data (Called by app after wake-up)',
            'POST /trigger-silent-push (Test endpoint)',
        ],
    });
});

app.listen(PORT, () => {
    console.log(`🚀 Server is running on http://localhost:${PORT}`);
});