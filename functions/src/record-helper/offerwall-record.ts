import * as admin from 'firebase-admin';
import * as constant from '../constant';
import * as other from '../helper/other-service';

export const addOfferwallRecord = async (
    provider: string,
    userId: string,
    rewardAmount: number,
    transId: string,
): Promise<Record<string, string>> => {
    try {
        userId = userId.trim();
        transId = transId.trim();
        rewardAmount = Math.floor(rewardAmount);

        const db = admin.firestore();
        const fieldValue = admin.firestore.FieldValue;

        const timestamp = fieldValue.serverTimestamp();
        const timestampMs = Date.now();

        if (!rewardAmount || isNaN(rewardAmount)) {
            return {
                'response': 'failure',
                'reason': 'Invalid reward amount'
            };
        }

        const userDbRef = db.collection('users').doc(userId);
        const userDoc = await userDbRef.get();

        if (!userDoc.exists) {
            return {
                'response': 'failure',
                'reason': 'User does not exist in the database'
            };
        }

        const userDocData = userDoc.data();
        if (!userDocData) {
            return {
                'response': 'failure',
                'reason': 'User data not found'
            };
        }

        let finalRewardAmount = rewardAmount;

        const powerUp = userDocData.powerUp || {};
        const powerUpStatus = other.getPowerUpStatus(powerUp);

        if (powerUpStatus.enabled) {
            const bonusAmount = Math.floor(rewardAmount * (powerUpStatus.percent / 100));
            finalRewardAmount += bonusAmount;
        }

        const fcmToken = userDocData.fcmToken;
        const userCountry: string = userDocData.userCountry ?? '';

        const orderId = other.genOrderID();
        const batch = db.batch();
        const coinsVal = fieldValue.increment(finalRewardAmount);

        const updateData: any = {
            coins: coinsVal,
            totalCoins: coinsVal,
            balance: coinsVal,
        };

        if (provider === 'PLAYTIME' || provider === 'SPECIAL_REWARD') {
            updateData.adjoeEarning = coinsVal;
        } else if (provider === 'PUBSCALE') {
            updateData.pubscaleEarning = coinsVal;
        } else {
            updateData.offersEarning = coinsVal;
        }

        batch.set(userDbRef, updateData, { merge: true });

        const referrer = userDocData.referrer;
        let referrerRewardAmount = 0;

        if (referrer) {
            const referrerDocRef = db.collection('users').doc(referrer);
            const referrerDoc = await referrerDocRef.get();

            if (referrerDoc.exists) {
                referrerRewardAmount = Math.floor(finalRewardAmount * constant.referrerCommision);
                const referrerCoinsVal = fieldValue.increment(referrerRewardAmount);
                batch.update(referrerDocRef, {
                    coins: referrerCoinsVal,
                    totalCoins: referrerCoinsVal,
                    balance: referrerCoinsVal,
                    referralEarning: referrerCoinsVal,
                });
            }
        }

        batch.set(userDbRef.collection('rewardHistory').doc(orderId), {
            provider: provider,
            rewardAmount: finalRewardAmount,
            timestamp: timestamp,
            timestampMs: timestampMs,
            orderId: orderId,
            transId: transId,
            referrerRewardAmount: referrerRewardAmount,
        });

        batch.set(db.collection('rewardRecord').doc(orderId), {
            transId: transId,
            provider: provider,
            userId: userId,
            rewardAmount: finalRewardAmount,
            timestamp: timestamp,
            timestampMs: timestampMs,
            orderId: orderId,
            referrerRewardAmount: referrerRewardAmount,
            country: userCountry,
        });

        if (fcmToken) {
            await other.sendFcmNotification({
                notification: {
                    title: 'Reward Received 🎉',
                    body: `You have received ${finalRewardAmount} diamond for completing an offer from ${other.formatProvider(provider)}`,
                },
                token: fcmToken,
            });
        }

        await batch.commit();

        return { 'response': 'success' };
    } catch (error) {
        console.error('Error in addOfferwallRecord:', error);
        return { 'response': 'failure', 'reason': 'An unexpected error occurred. Please try again later.' };
    }
};