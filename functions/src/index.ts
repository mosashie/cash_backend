import axios from 'axios';
import * as admin from 'firebase-admin';
import * as functions from 'firebase-functions';
import * as constant from './constant';
import * as ip from './helper/ip-service';
import { promoNotificationList } from './helper/notification-list';
import * as other from './helper/other-service';
import { addOfferwallRecord } from './record-helper/offerwall-record';
import { addRewardRecord } from './record-helper/reward-record';
import * as payment from './wallet-helper/payment-helper';
import crypto = require('crypto');

admin.initializeApp();

export const projectId: string = admin.instanceId().app.options.projectId || '';

export const onAppDataChange = functions.firestore.document('admin/appData').onUpdate(async (change, context) => {
    const beforeData = change.before.data();
    const afterData = change.after.data();

    if (JSON.stringify(beforeData) !== JSON.stringify(afterData)) {
        const newToken = other.genOrderID();
        await admin.firestore().collection('admin').doc('tokens').update({
            'appDataToken': newToken,
        });
    }
});

exports.resetLeaderboard = functions.pubsub.schedule('59 17 * * *').timeZone('Asia/Kolkata').onRun(async (context) => {
    try {
        await other.sendTopicNotification({
            notification: {
                title: '🏆 Leaderboard Reset Alert',
                body: '🔄 Leaderboard resetting is in progress',
            },
            topic: 'default',
        });

        const db = admin.firestore();

        const userDbRef = db.collection('users');

        const coinsDocs = await userDbRef.where('coins', '>', 0).orderBy('coins', 'desc').limit(10).get();
        const coinsBatch = db.batch();

        const addRewardPromises = coinsDocs.docs.map(async (doc: any) => {
            const userId = doc.data().userId;
            if (userId) {
                let coins = 0;
                const rank = coinsDocs.docs.indexOf(doc) + 1;

                if (rank === 1) {
                    coins = 1000;
                } else if (rank === 2) {
                    coins = 800;
                } else if (rank === 3) {
                    coins = 600;
                } else if (rank === 4) {
                    coins = 400;
                } else if (rank === 5) {
                    coins = 200;
                } else if (rank >= 6 && rank <= 10) {
                    coins = 100;
                }

                const result = await addRewardRecord(
                    'LEADERBOARD',
                    userId,
                    coins,
                    {
                        title: 'Congratulations 🎉',
                        body: `You have received ${coins} coins for being top ${rank} in the leaderboard`,
                    },
                );

                if (result.response === 'failure') {
                    console.log(result.reason);
                }
            }
        });

        await Promise.all(addRewardPromises);
        await coinsBatch.commit();

        let query = userDbRef.where('coins', '>', 0).limit(constant.batchSize);
        let lastDocument = null;
        let batchCount = 0;
        let snapshot;

        do {
            if (lastDocument) {
                query = query.startAfter(lastDocument);
            }

            snapshot = await query.get();

            if (snapshot.empty) {
                console.log('No more documents to process for coins reset.');
                break;
            }

            const batch = db.batch();

            snapshot.docs.forEach(doc => {
                batch.update(doc.ref, { coins: 0 });
            });

            await batch.commit();
            batchCount += snapshot.size;

            lastDocument = snapshot.docs[snapshot.size - 1];
        } while (snapshot.size >= constant.batchSize);

        console.log(`Processed ${batchCount} user documents for resetting coins.`);
    } catch (error) {
        console.error('Unexpected error in reset leaderboard and coins process:', error);
    }
});

exports.resetPayoutCount = functions.pubsub.schedule('59 17 * * *').timeZone('Asia/Kolkata').onRun(async (context) => {
    try {
        const db = admin.firestore();

        const userDbRef = db.collection('users');

        let query = userDbRef.where('dailyPayoutCount', '>', 0).limit(constant.batchSize);
        let lastDocument = null;
        let batchCount = 0;
        let snapshot;

        do {
            if (lastDocument) {
                query = query.startAfter(lastDocument);
            }

            snapshot = await query.get();

            if (snapshot.empty) {
                console.log('No more documents to process for payout count.');
                break;
            }

            const batch = db.batch();

            snapshot.docs.forEach(doc => {
                batch.update(doc.ref, { dailyPayoutCount: 0 });
            });

            await batch.commit();
            batchCount += snapshot.size;

            lastDocument = snapshot.docs[snapshot.size - 1];
        } while (snapshot.size >= constant.batchSize);

        console.log(`Processed ${batchCount} user documents for resetting payout count.`);
    } catch (error) {
        console.error('Unexpected error in reset payout count process:', error);
    }
});

exports.resetEnergy = functions.pubsub.schedule('59 17 * * *').timeZone('Asia/Kolkata').onRun(async (context) => {
    try {
        const db = admin.firestore();

        const userDbRef = db.collection('users');

        let query = userDbRef.where('energy', '>', 0).limit(constant.batchSize);
        let lastDocument = null;
        let batchCount = 0;
        let snapshot;

        do {
            if (lastDocument) {
                query = query.startAfter(lastDocument);
            }

            snapshot = await query.get();

            if (snapshot.empty) {
                console.log('No more documents to process for energy.');
                break;
            }

            const batch = db.batch();

            snapshot.docs.forEach((doc: any) => {
                batch.update(doc.ref, {
                    energy: 0,
                });
            });

            await batch.commit();
            batchCount += snapshot.size;

            lastDocument = snapshot.docs[snapshot.size - 1];
        } while (snapshot.size >= constant.batchSize);

        console.log(`Processed ${batchCount} user documents for resetting energy.`);
    } catch (error) {
        console.error('Unexpected error in reset energy process:', error);
    }
});

exports.getServerTime = functions.https.onCall(async () => {
    try {
        const time = Date.now();
        const current = new Date(time - 45000000);
        const convert = new Date(`${current.getMonth() + 1} ${current.getDate()}, ${current.getFullYear()} 23:59:59:30`);
        const leadTime: number = convert.getTime() - current.getTime();

        return {
            'status': 'success',
            'serverTime': time,
            'leaderboardTimeLeft': leadTime,
        };
    } catch (error) {
        console.error(error);

        return {
            'status': 'failure',
            'reason': error,
        };
    }
});

exports.requestPayout = functions.https.onCall(async (data, context) => {
    try {
        if (!context.auth || !context.auth.uid) {
            return {
                response: 'failure',
                reason: 'Access denied.',
            };
        }

        const userIP = ip.getRequestIpAddress(context.rawRequest);

        const db = admin.firestore();
        const userId = context.auth.uid.trim();
        const payoutId: string = data.id ? data.id : '';

        const userDoc = await db.collection('users').doc(userId).get();
        const userDocData = userDoc.data();

        if (!userDoc.exists || !userDocData) {
            return {
                response: 'failure',
                reason: 'User account not found.',
            };
        }

        if (userDocData.walletBlocked) {
            return {
                response: 'failure',
                reason: 'Your wallet is currently blocked. Please contact support for further assistance.',
            };
        }

        const balance: number = userDocData.balance ?? 0;
        const dailyPayoutCount: number = userDocData.dailyPayoutCount ?? 0;
        const userEmail = userDocData.userEmail ?? '';
        const adjoeEarning: number = userDocData.adjoeEarning ?? 0;
        const fcmToken: string = userDocData.fcmToken ?? '';
        const userDeviceId: string = userDocData.userDeviceId ?? '';
        const country: string = userDocData.userCountry ?? '';
        const energy: number = userDocData.energy ?? 0;

        const serverData = await db.collection('admin').doc('serverData').get();

        const walletEnabled = serverData.data()?.walletEnabled ?? false;

        if (!walletEnabled && constant.adminEmail !== userEmail) {
            return {
                response: 'failure',
                reason: 'Wallet is currently under maintenance. Please try again later.',
            };
        }

        if (adjoeEarning < 1) {
            return {
                response: 'failure',
                reason: 'Your wallet is locked. Please complete any task in Cash Games/Playtime to unlock it.',
                code: 'PLAYTIME',
            };
        }

        if (energy < constant.payoutEnergyRequired) {
            return {
                response: 'failure',
                reason: `Insufficient energy to process payment. Minimum ${constant.payoutEnergyRequired} energy required. You can earn more energy by playing the Image Captcha game from the dashboard.`,
                code: 'ENERGY',
            };
        }

        if (dailyPayoutCount >= constant.dailyMaxPayout) {
            return {
                response: 'failure',
                reason: 'DAILY_LIMIT',
            };
        }

        const { method, amount } = payment.splitMethodAndAmount(payoutId);

        if (method === '' || amount === 0) {
            return {
                response: 'failure',
                reason: 'Invalid voucher data. Please check and try again.',
            };
        }

        const methodDetails = userDocData[method];

        if (!methodDetails) {
            return {
                response: 'failure',
                reason: `Selected payment method's details not found in your account. Please add the required details.`,
            };
        }

        const duplicateDocs = await db.collection('users')
            .where(method, '==', methodDetails)
            .limit(5)
            .get();

        if (duplicateDocs.size > 4) {
            let batch = db.batch();
            duplicateDocs.docs.forEach(async (doc) => {
                await other.blockUserWallet(db, doc.id, 'MULTI_PAYEE_ACCOUNT');
            });

            await batch.commit();

            return {
                response: 'failure',
                reason: 'Your wallet is currently blocked. Please contact us for further assistance.',
            };
        }

        const methodDocRef = db.collection('walletCatalog').doc(method);
        const methodDoc = await methodDocRef.get();
        const methodDocData = methodDoc.data();

        if (!methodDoc.exists || !methodDocData) {
            return {
                response: 'failure',
                reason: `Selected payment method does not exist. Please select a valid method.`,
            };
        }

        if (!methodDocData.enabled) {
            return {
                response: 'failure',
                reason: `Selected payment method is currently disabled. Please try again later.`,
            };
        }

        const symbol: string = methodDocData.symbol ? methodDocData.symbol : '';

        const methodDenominationRef = methodDocRef.collection('denominations').doc(payoutId);
        const methodDenominationDoc = await methodDenominationRef.get();
        const methodDenominationData = methodDenominationDoc.data();

        if (!methodDenominationDoc.exists || !methodDenominationData) {
            return {
                response: 'failure',
                reason: 'The specified amount is invalid. Please select a valid amount.',
            };
        }

        if (!methodDenominationData.enabled) {
            return {
                response: 'failure',
                reason: 'This voucher is currently locked for you. Please earn more coins to unlock it.',
            };
        }

        if (methodDenominationData.amount !== amount) {
            return {
                response: 'failure',
                reason: 'The specified amount does not match our records. Please try again.',
            };
        }

        const coins: number = methodDenominationData.coins ? methodDenominationData.coins : 0;

        if (balance < coins) {
            return {
                response: 'failure',
                reason: 'Insufficient balance. Please earn more coins to proceed.',
            };
        }

        const orderId = other.genOrderID();

        return await payment.processPaymentRequest(
            method,
            methodDetails,
            amount,
            orderId,
            userId,
            userIP,
            fcmToken,
            coins,
            symbol,
            userEmail,
            userDeviceId,
            country,
        );
    } catch (error) {
        return {
            response: 'failure',
            reason: 'An error occurred while processing your request. Please try again later.',
        };
    }
});

exports.getXoxodayPaymentStatus = functions.pubsub.schedule('every 6 hours').timeZone('Asia/Kolkata').onRun(async () => {
    try {
        const db = admin.firestore();

        const paymentDbRef = db.collection('transactionRecord');
        const paymentDocs = await paymentDbRef.where('status', '==', 'processing').where('provider', '==', 'xoxoday').where('txnId', '!=', '').limit(50).get();

        if (paymentDocs.empty) {
            console.log('No pending xoxoday payments');
            return null;
        }

        const batch = db.batch();

        for (const doc of paymentDocs.docs) {
            try {
                const docData = doc.data();
                const orderId = doc.id;
                const txnId = docData.txnId;
                const coins = docData.coins;

                const requestData = {
                    orderId: String(txnId),
                    api_key: constant.payoutKey,
                    project_id: projectId,
                };

                const response = await axios.post(constant.xoxoday.status, requestData, {
                    headers: {
                        'X-Secure-Key': constant.secureKey,
                        'Content-Type': 'application/json',
                    }
                });

                if (response.status === 200) {
                    if (response.data.status == 'success') {
                        batch.update(doc.ref, {
                            status: 'paid',
                            exTimestamp: admin.firestore.FieldValue.serverTimestamp(),
                            voucherCode: response.data.voucherCode,
                        });

                        const userDoc = await db.collection('users').doc(docData.userId).collection('transactionHistory').doc(orderId).get();

                        batch.update(userDoc.ref, {
                            status: 'paid',
                            voucherCode: response.data.voucherCode,
                        });

                        await other.sendFcmNotificationViaUid(
                            docData.userId,
                            {
                                title: 'Payment Success',
                                body: 'Your payment has been successfully processed',
                            }
                        );
                    } else if (response.data.status == 'failed') {
                        batch.update(doc.ref, {
                            status: 'failed',
                            exTimestamp: admin.firestore.FieldValue.serverTimestamp(),
                        });

                        const userDoc = await db.collection('users').doc(docData.userId).get();
                        const userDocTxnColl = await userDoc.ref.collection('transactionHistory').doc(orderId).get();

                        batch.update(userDoc.ref, {
                            balance: admin.firestore.FieldValue.increment(coins),
                            totalPayoutCount: admin.firestore.FieldValue.increment(-1),
                        });

                        batch.update(userDocTxnColl.ref, {
                            status: 'failed',
                        });

                        await other.sendFcmNotificationViaUid(
                            docData.userId,
                            {
                                title: 'Payment Failed',
                                body: 'Your payment request has been failed, the coins has been refunded to your wallet',
                            }
                        );
                    }
                } else {
                    console.error(`Error processing transaction ${doc.id}:`);
                }
            } catch (error) {
                console.error(`Error processing transaction ${doc.id}:`, error);
            }
        }
        await batch.commit();
    } catch (error) {
        console.error('Error fetching payment documents:', error);
    }
    return null;
});

exports.getCashfreePaymentStatus = functions.pubsub.schedule('every 30 minutes').timeZone('Asia/Kolkata').onRun(async () => {
    try {
        const db = admin.firestore();

        const paymentDbRef = db.collection('transactionRecord');
        const paymentDocs = await paymentDbRef.where('status', '==', 'processing').where('provider', '==', 'cashfree').where('txnId', '!=', '').limit(50).get();

        if (paymentDocs.empty) {
            console.log('No pending cashfree payments');
            return null;
        }

        const batch = db.batch();

        for (const doc of paymentDocs.docs) {
            try {
                const docData = doc.data();
                const orderId = doc.id;
                const coins = docData.coins;
                const txnId = docData.txnId;

                const requestData = {
                    reference_id: txnId,
                    transfer_id: orderId,
                    api_key: constant.payoutKey,
                };

                const response = await axios.post(constant.cashfree.status, requestData, {
                    headers: {
                        'X-Secure-Key': constant.secureKey,
                        'Content-Type': 'application/json',
                    }
                });

                if (response.status === 200) {
                    if (response.data.status == 'success') {
                        batch.update(doc.ref, {
                            status: 'paid',
                            exTimestamp: admin.firestore.FieldValue.serverTimestamp(),
                        });

                        const userDoc = await db.collection('users').doc(docData.userId).collection('transactionHistory').doc(orderId).get();

                        batch.update(userDoc.ref, {
                            status: 'paid',
                        });

                        await other.sendFcmNotificationViaUid(
                            docData.userId,
                            {
                                title: 'Payment Success',
                                body: 'Your payment has been successfully processed',
                            }
                        );
                    } else if (response.data.status == 'failed') {
                        batch.update(doc.ref, {
                            status: 'failed',
                            exTimestamp: admin.firestore.FieldValue.serverTimestamp(),
                        });

                        const userDoc = await db.collection('users').doc(docData.userId).get();
                        const userDocTxnColl = await userDoc.ref.collection('transactionHistory').doc(orderId).get();

                        batch.update(userDoc.ref, {
                            balance: admin.firestore.FieldValue.increment(coins),
                            totalPayoutCount: admin.firestore.FieldValue.increment(-1),
                        });

                        batch.update(userDocTxnColl.ref, {
                            status: 'failed',
                        });

                        await other.sendFcmNotificationViaUid(
                            docData.userId,
                            {
                                title: 'Payment Failed',
                                body: 'Your payment request has been failed, the coins has been refunded to your wallet',
                            }
                        );
                    }
                } else {
                    console.error(`Error processing transaction ${doc.id}:`);
                }
            } catch (error) {
                console.error(`Error processing transaction ${doc.id}:`, error);
            }
        }
        await batch.commit();
    } catch (error) {
        console.error('Error fetching payment documents:', error);
    }
    return null;
});

exports.authenticateUser = functions.https.onCall(async (data, context) => {
    if (!context.auth || !context.auth.uid) {
        return {
            response: 'failure',
            reason: 'Access denied',
        };
    }

    const userId = context.auth.uid.trim();
    const userEmail = context.auth.token.email?.trim() || '';
    const userCountry = context.rawRequest.headers['x-appengine-country']?.toString() || '';
    const userIP = ip.getRequestIpAddress(context.rawRequest);

    try {
        await ip.trackIp(userIP, userId, userCountry, userEmail);
        return {
            response: 'success',
        };
    } catch (error) {
        console.error('Failed to authenticate user: ', error);
        return {
            response: 'failure',
            reason: 'Internal server error',
        };
    }
});

exports.quizBonus = functions.https.onCall(async (data, context) => {
    try {
        if (!context.auth || !context.auth.uid) {
            return {
                'response': 'failure',
                'reason': 'Access denied',
            };
        }

        if (typeof data.coins !== 'number' || data.coins <= 0 || data.coins >= 100) {
            return {
                'response': 'failure',
                'reason': 'Invalid coins value',
            };
        }

        const uid = context.auth.uid.trim();
        const coinsToAdd = data.coins;

        const userDoc = await admin.firestore().collection('users').doc(uid).get();

        if (!userDoc.exists) {
            return {
                'response': 'failure',
                'reason': 'User not found',
            };
        }

        const quizCompleted: number = userDoc.data()?.quizCompleted || false;

        if (quizCompleted) {
            return {
                'response': 'failure',
                'reason': 'Quiz already completed',
            };
        }

        await admin.firestore().collection('users').doc(uid).set({
            'quizCompleted': true,
        }, { merge: true });

        const result = await addRewardRecord(
            'MATH_QUIZ',
            uid,
            coinsToAdd,
            {
                title: 'Congratulations 🎉',
                body: `You have received ${coinsToAdd} coins`,
            },
        );

        if (result.response === 'failure') {
            console.log(result.reason);
        }

        return {
            'response': 'success',
        };
    } catch (error) {
        return {
            'response': 'failure',
            'reason': error,
        };
    }
});

exports.claimEnergy = functions.https.onCall(async (data, context) => {
    if (!context.auth) {
        return {
            'response': 'failure',
            'reason': 'Access denied'
        };
    }

    const uid = context.auth.uid?.trim();
    const count = data.count ?? 1;
    const type = data.type ?? '';

    if (!uid) {
        return {
            'response': 'failure',
            'reason': 'UserId is not available'
        };
    }

    if (count <= 0) {
        return {
            'response': 'failure',
            'reason': 'Invalid count value'
        };
    }

    try {
        const userRef = admin.firestore().collection('users').doc(uid);
        const userDoc = await userRef.get();

        if (!userDoc.exists) {
            return {
                'response': 'failure',
                'reason': 'User not found'
            };
        }

        const userData = userDoc.data();
        const currentEnergy = userData?.energy ?? 0;
        const streakCompleted = userData?.streakCompleted ?? false;

        if (type === 'streak' && streakCompleted) {
            return {
                'response': 'failure',
                'reason': 'Already streak claimed'
            };
        }

        if (currentEnergy + count > constant.dailyEnergyLimit) {
            return {
                'response': 'failure',
                'reason': 'DAILY_LIMIT'
            };
        }

        let updateData: any = {
            'energy': admin.firestore.FieldValue.increment(count),
        };

        if (type === 'streak') {
            updateData['streakCompleted'] = true;
        }

        await userRef.update(updateData);

        return {
            'response': 'success'
        };
    } catch (error) {
        console.error('Error claiming energy:', error);
        return {
            'response': 'failure',
            'reason': 'Internal Server Error',
        };
    }
});

exports.claimPowerUp = functions.https.onCall(async (data, context) => {
    if (!context.auth) {
        return {
            'response': 'failure',
            'reason': 'Access denied'
        };
    }

    const uid = context.auth.uid?.trim();
    let percent = data.percent ?? 0;

    if (!uid) {
        return {
            'response': 'failure',
            'reason': 'UserId is not available'
        };
    }

    if (percent <= 0 || percent > 20) {
        return {
            'response': 'failure',
            'reason': 'Invalid percent value (Must be between 1-20)'
        };
    }

    try {
        const userRef = admin.firestore().collection('users').doc(uid);
        const userDoc = await userRef.get();

        if (!userDoc.exists) {
            return {
                'response': 'failure',
                'reason': 'User not found'
            };
        }

        const userData = userDoc.data();
        const currentPowerUp = userData?.powerUp ?? {};
        const lastTimestamp = currentPowerUp.timestamp ?? null;
        const now = admin.firestore.Timestamp.now();
        const currentEnergy = userData?.energy ?? 0;

        const energyCost = percent * 3;

        if (currentEnergy < energyCost) {
            return {
                'response': 'failure',
                'reason': 'Not enough energy to activate Power-Up'
            };
        }

        if (lastTimestamp) {
            const lastTimestampDate = lastTimestamp.toDate();
            const hoursDifference = (now.toDate().getTime() - lastTimestampDate.getTime()) / (1000 * 60 * 60);

            if (hoursDifference < 24) {
                return {
                    'response': 'failure',
                    'reason': 'Power-Up already claimed within 24 hours'
                };
            }
        }

        const updateData = {
            'powerUp': {
                'percent': percent,
                'timestamp': now
            },
            'energy': admin.firestore.FieldValue.increment(-energyCost),
        };

        await userRef.update(updateData);

        return {
            'response': 'success',
        };
    } catch (error) {
        console.error('Error claiming power-up:', error);
        return {
            'response': 'failure',
            'reason': 'Internal Server Error',
        };
    }
});

exports.followReward = functions.https.onCall(async (data, context) => {
    try {
        if (!context.auth || !context.auth.uid) {
            return {
                response: 'failure',
                reason: 'Access denied',
            };
        }

        const userId = context.auth.uid.trim();
        const tag = data.tag ? data.tag.trim() : '';

        if (userId === '' || tag === '') {
            return {
                response: 'failure',
                reason: 'Invalid data',
            };
        }

        const db = admin.firestore();

        const tagDoc = await db.collection('socials').doc(tag).get();
        const tagData = tagDoc.data();

        if (!tagDoc.exists || !tagData?.active) {
            return {
                response: 'failure',
                reason: 'Invalid or inactive tag',
            };
        }

        const platform = tagData.type;

        const userDoc = await db.collection('users').doc(userId).get();
        const userDocData = userDoc.data();

        const socialFollowed = userDocData?.socialFollowed || [];

        if (socialFollowed.includes(tag)) {
            return {
                response: 'failure',
                reason: 'Platform is already followed',
            };
        }

        const batch = db.batch();

        batch.update(userDoc.ref, {
            socialFollowed: admin.firestore.FieldValue.arrayUnion(tag),
        });

        await batch.commit();

        const result = await addRewardRecord(
            'FOLLOW_REWARD',
            userId,
            10,
            {
                title: 'Congratulations 🎉',
                body: `You have received 10 coins for following us on ${platform}.`,
            },
        );

        if (result.response === 'failure') {
            console.log(result.reason);
        }

        return {
            response: 'success',
        };
    } catch (error) {
        console.error('Error in follow reward: ', error);

        return {
            response: 'failure',
            reason: 'An unexpected error occurred. Please try again later.',
        };
    }
});

exports.reviewTaskReward = functions.https.onCall(async (data, context) => {
    try {
        if (!context.auth || !context.auth.uid) {
            return {
                response: 'failure',
                reason: 'Access denied',
            };
        }

        const userId = context.auth.uid.trim();
        const name = data.name ? data.name.trim() : '';

        if (userId === '' || name === '') {
            return {
                response: 'failure',
                reason: 'Invalid data',
            };
        }

        const db = admin.firestore();

        const nameDoc = await db.collection('reviewTask').doc(name).get();
        const nameData = nameDoc.data();

        if (!nameDoc.exists || !nameData?.enabled) {
            return {
                response: 'failure',
                reason: 'Invalid or inactive offer',
            };
        }

        const link = nameData.link;

        const userDoc = await db.collection('users').doc(userId).get();
        const userDocData = userDoc.data();

        const reviewedList = userDocData?.reviewedList || [];
        const email = userDocData?.userEmail || '';

        if (reviewedList.includes(name)) {
            return {
                response: 'failure',
                reason: 'Offer is already completed',
            };
        }

        const batch = db.batch();

        batch.update(userDoc.ref, {
            reviewedList: admin.firestore.FieldValue.arrayUnion(name),
        });

        await batch.commit();

        let addCoins = true;

        try {
            const apiResponse = await axios.post(constant.reviewTaskUrl, {
                email: email,
                link: link,
                appName: constant.appName,
            });

            if (apiResponse.status == 200 && apiResponse.data == '1') {
                addCoins = false;
            } else {
                addCoins = true;
            }
        } catch (apiError) {
            addCoins = true;
        }

        if (addCoins) {
            console.log('Adding coins for review task');
            const result = await addRewardRecord(
                'REVIEW_&_EARN',
                userId,
                150,
                {
                    title: 'Reward Received 🎉',
                    body: `You have received 150 coins for completing a task`,
                },
            );

            if (result.response === 'failure') {
                console.log(result.reason);
            }
        } else {
            console.log('Not adding coins for review task');
        }

        return {
            response: 'success',
        };
    } catch (error) {
        console.error('Error in review task reward: ', error);

        return {
            response: 'failure',
            reason: 'An unexpected error occurred. Please try again later.',
        };
    }
});

exports.ratingReward = functions.https.onCall(async (data, context) => {
    try {
        if (!context.auth || !context.auth.uid) {
            return {
                'response': 'failure',
                'reason': 'Access denied',
            };
        }

        const userId = context.auth.uid.trim();

        if (userId === '') {
            return {
                'response': 'failure',
                'reason': 'Invalid data',
            };
        }

        const db = admin.firestore();

        const userDoc = await db.collection('users').doc(userId).get();
        const userDocData = userDoc.data();

        const rated = userDocData?.rated || false;

        if (rated) {
            return {
                'response': 'failure',
                'reason': 'Already rating done',
            };
        }

        const batch = db.batch();

        batch.update(userDoc.ref, {
            rated: true,
        });

        await batch.commit();

        const result = await addRewardRecord(
            'RATING_REWARD',
            userId,
            50,
            {
                title: 'Congratulations 🎉',
                body: 'You have received 50 coins for rating us on Play Store.',
            },
        );

        if (result.response === 'failure') {
            console.log(result.reason);
        }

        return {
            'response': 'success',
        };
    } catch (error) {
        console.error('Error in rating reward: ', error);

        return {
            'response': 'failure',
            'reason': 'An unexpected error occurred. Please try again later.',
        };
    }
});

exports.creditSignupBonus = functions.https.onCall(async (data, context) => {
    try {
        if (!context.auth || !context.auth.uid) {
            return {
                'response': 'failure',
                'reason': 'Access denied',
            };
        }

        const userId = context.auth.uid.trim();
        const inputSource = data.source;

        if (!userId) {
            return {
                'response': 'failure',
                'reason': 'User ID not provided',
            };
        }

        const userRef = admin.firestore().collection('users').doc(userId);
        const userSnapshot = await userRef.get();

        if (!userSnapshot.exists) {
            return {
                'response': 'failure',
                'reason': 'User not found',
            };
        }

        const userData = userSnapshot.data();

        const referred = userData?.referred || false;

        if (!referred) {
            const rewardHistorySnapshot = await userRef.collection('rewardHistory').limit(1).get();

            if (!rewardHistorySnapshot.empty) {
                return {
                    'response': 'failure',
                    'reason': 'User has existing rewards',
                };
            }

            const result = await addRewardRecord(
                'JOINING_BONUS',
                userId,
                50,
                {
                    title: 'Congratulations 🎉',
                    body: 'You have received 50 coins as joining bonus',
                },
            );

            if (inputSource) {
                await userRef.update({
                    source: inputSource,
                });
            }

            if (result.response === 'failure') {
                console.log(result.reason);
            }

            return {
                'response': 'success',
            };
        } else {
            return {
                'response': 'failure',
                'reason': 'User is already joined',
            };
        }
    } catch (error) {
        console.error('Error in credit signup bonus:', error);

        return {
            'response': 'failure',
            'reason': 'An unexpected error occurred. Please try again later.',
        };
    }
});

exports.setReferral = functions.https.onCall(async (data, context) => {
    try {
        const reqIp: string = ip.getRequestIpAddress(context.rawRequest);

        const uid: string = context.auth?.uid ? context.auth.uid.trim() : '';

        if (!uid || uid == '') {
            return {
                'response': 'failure',
                'reason': 'User id is not available',
            };
        }

        const usersCol = admin.firestore().collection('users');

        const userDbRef = usersCol.doc(uid);

        const userDoc = await userDbRef.get();

        if (!userDoc.exists) {
            return {
                'response': 'failure',
                'reason': 'User document is not available',
            };
        }

        const userDocData = userDoc.data();

        if (userDocData?.referred || (userDocData?.referrer != null && userDocData?.referrer.isNotEmpty)) {
            return {
                'response': 'failure',
                'reason': 'Already invited.',
            };
        }

        const referralCode: string = data.referralCode ? data.referralCode.trim() : '';

        if (!referralCode || referralCode == '') {
            return {
                'response': 'failure',
                'reason': 'Referral code is not available'
            };
        }

        const inviterDoc = await usersCol.where('referralCode', '==', referralCode).get();

        if (inviterDoc.empty) {
            console.error(`Failure: Inviter data is not available ${uid} ${referralCode}`);

            const result = await addRewardRecord(
                'JOINING_BONUS',
                uid,
                50,
                {
                    title: 'Congratulations 🎉',
                    body: 'You have received 50 coins as joining bonus',
                },
            );

            if (result.response === 'failure') {
                console.log(result.reason);
            }

            console.log('Signup bonus credited successfully');

            return {
                response: 'success',
            };
        }

        const inviterDocData = inviterDoc.docs[0].data();

        if (inviterDocData.userId === uid) {
            return {
                'response': 'failure',
                'reason': 'Inviter and user are same'
            };
        }

        const inviterIP = inviterDocData.userIP;

        if (reqIp && inviterIP && reqIp === inviterIP) {
            return {
                'response': 'failure',
                'reason': 'Requester and Inviter cannot have the same IP address'
            };
        }

        const inviterUid: string = inviterDocData.userId;

        await userDbRef.set({
            referred: true,
            referrer: inviterUid,
            source: referralCode,
        }, { merge: true });

        const result = await addRewardRecord(
            'SIGNUP_BONUS',
            uid,
            100,
            {
                title: 'Congratulations 🎉',
                body: `You have received 100 coins as signup up using referral link.`
            },
        );

        if (result.response === 'failure') {
            console.error(`Failure adding reward: ${result.reason}`);
            return {
                response: 'failure',
                reason: result.reason,
            };
        }

        const inviterReferralCount = inviterDocData.referralCount;
        const inviterEmail = inviterDocData.userEmail;
        let giveReward = false;

        if (inviterReferralCount > 500 && constant.adminEmail !== inviterEmail) {
            if (Math.random() > 0.7) {
                giveReward = true;
            } else {
                console.error(`Reward not given due to 70% probability logic.`);
            }
        } else {
            giveReward = true;
        }

        if (giveReward) {
            await usersCol.doc(inviterUid).update({
                referralCount: admin.firestore.FieldValue.increment(1),
            });
        }

        console.log(`Referral process completed successfully`);

        await userDbRef.update({
            source: referralCode,
        });

        return {
            response: 'success'
        };
    } catch (error) {
        console.error(error);
        return {
            'response': 'failure',
            'reason': error,
        };
    }
});

exports.clickBonus = functions.https.onCall(async (data, context) => {
    try {
        if (!context.auth || !context.auth.uid) {
            return {
                response: 'failure',
                reason: 'Access denied',
            };
        }

        const userId = context.auth.uid.trim();
        const diamond = data.coins ?? 50;

        if (userId === '' || diamond <= 0) {
            return {
                response: 'failure',
                reason: 'Invalid data',
            };
        }

        const now = admin.firestore.Timestamp.now();
        const twentyFourAgo = admin.firestore.Timestamp.fromMillis(
            now.toMillis() - 24 * 60 * 60 * 1000
        );

        const recentRewardSnapshot = await admin.firestore()
            .collection(`users/${userId}/rewardHistory`)
            .where('provider', '==', 'CLICK_BONUS')
            .where('timestamp', '>=', twentyFourAgo)
            .limit(1)
            .get();

        if (!recentRewardSnapshot.empty) {
            return {
                response: 'failure',
                reason: 'Duplicate reward detected within 24 hours',
            };
        }

        const result = await addRewardRecord(
            'CLICK_BONUS',
            userId,
            diamond,
            {
                title: 'Congratulations 🎉',
                body: `You have received ${diamond} diamond.`,
            },
        );

        if (result.response === 'failure') {
            console.log(result.reason);
        }

        return {
            response: 'success',
        };
    } catch (error) {
        console.error('Error in click bonus: ', error);

        return {
            response: 'failure',
            reason: 'An unexpected error occurred. Please try again later.',
        };
    }
});

exports.sendPromoNotification = functions.pubsub.schedule('every 410 minutes').timeZone('Asia/Kolkata').onRun(async () => {
    const randomNotification: constant.NotificationType = promoNotificationList[Math.floor(Math.random() * promoNotificationList.length)];

    await other.sendTopicNotification({
        notification: randomNotification,
        topic: 'promo',
    });
});

export const pubscalePostback = functions.https.onRequest(async (req, res) => {
    try {
        const body = req.query;
        const reqIp: string = ip.getRequestIpAddress(req);

        console.log(body);

        if (body == undefined || body.user_id == undefined || reqIp !== constant.pubscaleServerIp) {
            res.status(404).send('0');
            return;
        }

        const userId: string = (body.user_id as string).trim();
        const transId: string = (body.token as string).trim();
        const rewardAmount: number = +body.value!;

        const providedSignature = (body!.signature as string).trim();

        const template = `${constant.pubscaleKey}.${userId}.${Math.floor(rewardAmount)}.${transId}`;
        const calculatedSignature = crypto.createHash('md5').update(template).digest('hex');

        if (calculatedSignature !== providedSignature) {
            res.status(401).send('0');
            return;
        }

        const result = await addOfferwallRecord('PUBSCALE', userId, rewardAmount, transId);

        if (result.response === 'failure') {
            console.log(result.reason);
        }

        res.status(200).send('1');
    } catch (error) {
        console.error('Error in Pubscale Postback: ', error);
        res.status(500).send('0');
    }
});

export const adscendMediaPostback = functions.https.onRequest(async (req, res) => {
    try {
        const body = req.query;
        const reqIp: string = ip.getRequestIpAddress(req);

        console.log(body);

        if (body == undefined || body.sub1 == undefined || body.sub2 == undefined || !constant.adscendMediaServerIpList.includes(reqIp)) {
            res.status(401).send('0');
            return;
        }

        const userId: string = (body.sub2 as string).trim();
        const transId: string = (body.tid as string).trim();
        const rewardAmount: number = +body.cur!;

        const result = await addOfferwallRecord('ADSCEND_MEDIA', userId, rewardAmount, transId);

        if (result.response === 'failure') {
            console.log(result.reason);
        }

        res.status(200).send('1');
    } catch (error) {
        console.error('Error in Adscend Media Postback:', error);
        res.status(500).send('0');
    }
});

export const cpxResearchPostback = functions.https.onRequest(async (req, res) => {
    try {
        const body = req.query;
        const reqIp: string = ip.getRequestIpAddress(req);

        console.log(body);

        if (body == undefined || body.user_id == undefined || !constant.cpxServerIpList.includes(reqIp)) {
            res.status(401).send('0');
            return;
        }

        const userId: string = (body.user_id as string).trim();
        const transId: string = (body.trans_id as string).trim();
        const receivedHash: string = (body.hash as string).trim();

        const expectedHash = crypto.createHash('md5').update(`${transId}-${constant.cpxKey}`).digest('hex');

        if (receivedHash !== expectedHash) {
            res.status(403).send('0');
            return;
        }

        let rewardAmount = 0;

        if (body.status == '2') {
            rewardAmount = -1 * Math.abs(Math.floor(+body.amount_local!));
        } else {
            rewardAmount = Math.abs(Math.floor(+body.amount_local!));
        }

        const result = await addOfferwallRecord('CPX_RESEARCH', userId, rewardAmount, transId);

        if (result.response === 'failure') {
            console.log(result.reason);
        }

        res.status(200).send('1');
    } catch (error) {
        console.error('Error in CPX Research Postback:', error);
        res.status(500).send('0');
    }
});

export const bitlabsPostback = functions.https.onRequest(async (req, res) => {
    try {
        const body = req.query;

        console.log(body);

        if (!body || !body.uid || !body.hash) {
            res.status(400).send('0');
            return;
        }

        const userId: string = (body.uid as string).trim();
        const transId: string = (body.tx as string).trim();
        const rewardAmount: number = +body.val!;

        const result = await addOfferwallRecord('BITLABS', userId, rewardAmount, transId);

        if (result.response === 'failure') {
            console.log(result.reason);
        }

        res.status(200).send('1');
    } catch (error) {
        console.error('Error in Bitlabs Postback:', error);
        res.status(500).send('Internal Server Error');
    }
});

export const adjoePostback = functions.https.onRequest(async (req, res) => {
    try {
        const queryParams = req.query;
        const reqIp: string = ip.getRequestIpAddress(req);

        console.log(queryParams);

        if (!queryParams || !queryParams.uid || !constant.adjoeServerIpList.includes(reqIp)) {
            res.status(404).send('0');
            return;
        }

        const userId: string = (queryParams.uid as string).trim();
        const transId: string = (queryParams.tranx as string).trim();
        const rewardAmount: number = +queryParams.coins!;

        const currency: string = (queryParams.currency as string).trim();
        const device_id: string = (queryParams.device_id as string).trim();
        const sdk_app_id: string = (queryParams.sdk_app_id as string).trim();

        const sidData = transId + userId + currency + rewardAmount + device_id + sdk_app_id + constant.adjoekey;
        const sid = crypto.createHash('sha1').update(sidData).digest('hex');

        if (queryParams.sid !== sid) {
            res.status(403).send('0');
            return;
        }

        const result = await addOfferwallRecord('PLAYTIME', userId, rewardAmount, transId);

        if (result.response === 'failure') {
            console.log(result.reason);
        }

        res.status(200).send('1');
    } catch (error) {
        console.error('Error in Adjoe Postback:', error);
        res.status(500).send('Internal Server Error');
    }
});

export const timewallPostback = functions.https.onRequest(async (req, res) => {
    try {
        const body = req.query;

        const reqIp: string = ip.getRequestIpAddress(req);

        console.log(body);

        if (body == undefined || body.userID == undefined || reqIp !== constant.timewallServerIp) {
            res.sendStatus(404).send('0');
            return;
        }

        const userId: string = (body.userID as string).trim();
        const transId: string = (body.transactionID as string).trim();
        const rewardAmount: number = Math.floor(+body.currencyAmount!);
        const usdEarning: number = +body.revenue!;
        const receivedHash = body.hash;
        const stringToHash = `${userId}${usdEarning}${constant.timewallKey}`;
        const hash = crypto.createHash('sha256').update(stringToHash).digest('hex');

        if (hash !== receivedHash) {
            res.status(401).send('Unauthorized');
            return;
        }

        const result = await addOfferwallRecord('TIMEWALL', userId, rewardAmount, transId);

        if (result.response === 'failure') {
            console.log(result.reason);
        }

        res.status(200).send('OK');
    } catch (error) {
        console.error('Error in Timewall Postback:', error);
        res.status(500).send('Internal Server Error');
    }
});

export const notikPostback = functions.https.onRequest(async (req, res) => {
    try {
        const body = req.query;

        const reqIp: string = ip.getRequestIpAddress(req);

        console.log(body);

        if (body == undefined || body.user_id == undefined || reqIp !== constant.notikServerIp) {
            res.sendStatus(404).send('0');
            return;
        }

        const userId: string = (body.user_id as string).trim();
        const transId: string = (body.txn_id as string).trim();
        const rewardAmount: number = +body.amount!;

        await addOfferwallRecord('NOTIK', userId, rewardAmount, transId);
        res.status(200).send('1');
        return;
    } catch (error) {
        console.error('Error in Timewall Postback:', error);
        res.status(500).send('Internal Server Error');
    }
});

export const toroxPostback = functions.https.onRequest(async (req, res) => {
    try {
        const body = req.query;
        const reqIp: string = ip.getRequestIpAddress(req);

        console.log(body);

        if (!body || !body.user_id || reqIp !== constant.toroxServerIp) {
            console.error('Invalid parameters');
            res.sendStatus(404).send('0');
            return;
        }

        const userId: string = (body.user_id as string).trim();
        const transId: string = (body.id as string).trim();
        const rewardAmount: number = Math.floor(+body.amount!);
        const offerId: string = (body.oid as string).trim();
        const providedSig: string = (body.sig as string).trim();

        const expectedSig = crypto.createHash('md5').update(`${offerId}-${userId}-${constant.toroxkey}`).digest('hex');

        if (providedSig !== expectedSig) {
            console.error('Invalid signature');
            res.status(403).send('0');
            return;
        }

        const result = await addOfferwallRecord('TOROX', userId, rewardAmount, transId);

        if (result.response === 'failure') {
            console.log(result.reason);
        }

        res.status(200).send('1');
    } catch (error) {
        console.error('Error in Torox Postback:', error);
        res.status(500).send('0');
    }
});

export const specialRewardPostback = functions.https.onRequest(async (req, res) => {
    try {
        const { apiKey, email, id, coins } = req.body;

        if (!apiKey || !email || !id || !coins) {
            res.status(400).send('Missing required parameters: apiKey, email, id, or coins.');
            return;
        }

        if (apiKey !== constant.mysteryKey) {
            res.status(403).send('Unauthorized');
            return;
        }

        const trimmedEmail: string = email.trim();
        const userRef = admin.firestore().collection('users');
        const userSnapshot = await userRef.where('userEmail', '==', trimmedEmail).limit(1).get();

        if (userSnapshot.empty) {
            res.status(404).send('User not found');
            return;
        }

        const userId: string = userSnapshot.docs[0].id;
        const transId: string = id.trim();
        const rewardAmount: number = Math.floor(+coins);

        const result = await addOfferwallRecord('SPECIAL_REWARD', userId, rewardAmount, transId);

        if (result.response === 'failure') {
            console.log(result.reason);
        }

        res.status(200).send('Success');
    } catch (error) {
        console.error('Error in Special Reward Postback:', error);
        res.status(500).send('Internal server error');
    }
});

export const mysteryAppPostback = functions.https.onRequest(async (req, res) => {
    try {
        const { referralCode, id, coins, apiKey } = req.body || {};

        if (!referralCode || !id || !coins || !apiKey) {
            res.status(400).send('Missing required fields');
            return;
        }

        if (apiKey !== constant.mysteryKey) {
            res.status(403).send('Unauthorized');
            return;
        }

        const userSnapshot = await admin.firestore().collection('users')
            .where('referralCode', '==', referralCode).limit(1).get();

        if (userSnapshot.empty) {
            res.status(404).send('User not found');
            return;
        }

        const userId = userSnapshot.docs[0].id;
        const rewardAmount = Math.floor(+coins);

        const now = admin.firestore.Timestamp.now();
        const eighteenHoursAgo = admin.firestore.Timestamp.fromMillis(
            now.toMillis() - 18 * 60 * 60 * 1000
        );

        const recentRewardSnapshot = await admin.firestore()
            .collection(`users/${userId}/rewardHistory`)
            .where('provider', '==', 'MYSTERY_APP_REWARD')
            .where('timestamp', '>=', eighteenHoursAgo)
            .limit(1)
            .get();

        if (!recentRewardSnapshot.empty) {
            res.status(409).send('Duplicate reward detected within 18 hours');
            return;
        }

        const result = await addOfferwallRecord('MYSTERY_APP_REWARD', userId, rewardAmount, id);

        if (result.response === 'failure') {
            console.error(result.reason);
        }

        res.status(200).send('Success');
    } catch (error) {
        console.error('Error in Mystery App Postback:', error);
        res.status(500).send('Internal server error');
    }
});

export const readEarnPostback = functions.https.onRequest(async (req, res) => {
    try {
        const { apiKey, userId, txnId, coins } = req.body;

        if (!apiKey || !userId || !txnId || !coins) {
            res.status(400).send('Missing required parameters: apiKey, userId, txnId, or coins.');
            return;
        }

        if (apiKey !== constant.mysteryKey) {
            res.status(403).send('Unauthorized');
            return;
        }

        const rewardAmount: number = Math.floor(coins);

        const result = await addOfferwallRecord('READ_&_EARN', userId, rewardAmount, txnId);

        if (result.response === 'failure') {
            console.log(result.reason);
        }

        res.status(200).send('Success');
    } catch (error) {
        console.error('Error in Read Earn Postback:', error);
        res.status(500).send('Internal server error');
    }
});