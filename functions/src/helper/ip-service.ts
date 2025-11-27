import axios from 'axios';
import * as admin from 'firebase-admin';
import * as functions from 'firebase-functions';
import * as constant from '../constant';

export const trackIp = async (
    userIP: string,
    userId: string,
    userCountry: string,
    email: string,
) => {
    const db = admin.firestore();
    const userDbRef = db.collection('users').doc(userId);

    const userData: {
        userIP: string;
        userCountry: string;
        lastLoginTimestamp: admin.firestore.FieldValue;
        normalUser: boolean;
        streak?: number;
        streakCompleted?: boolean;
        regionName?: string;
        isp?: string;
    } = {
        userIP,
        userCountry,
        lastLoginTimestamp: admin.firestore.FieldValue.serverTimestamp(),
        normalUser: true,
        streakCompleted: false,
    };

    if (!email.endsWith('@gmail.com')) {
        userData.normalUser = false;
    }

    if (!userIP) {
        userData.normalUser = false;
    } else {
        const ipApiPromise = axios.get(constant.ipApiBaseUrl + userIP + constant.ipApiQuery);
        const userDocPromise = userDbRef.get();

        try {
            const [ipApiResponse, userDoc] = await Promise.all([ipApiPromise, userDocPromise]);

            if (ipApiResponse.data.status === 'success') {
                const { regionName, isp } = ipApiResponse.data;

                if (checkForGoogle(isp)) {
                    userData.normalUser = false;
                }

                Object.assign(userData, { regionName, isp });
            } else {
                userData.normalUser = false;
            }

            if (userDoc.exists) {
                const userDocData = userDoc.data();
                const lastLoginTimestamp = userDocData?.lastLoginTimestamp?.toDate();
                let streak = userDocData?.streak ?? 0;
                let previousStreak = streak; 
                let previousStreakCompleted = userDocData?.streakCompleted ?? false;

                if (lastLoginTimestamp) {
                    const now = new Date();
                    const lastLoginDate = new Date(
                        lastLoginTimestamp.getFullYear(),
                        lastLoginTimestamp.getMonth(),
                        lastLoginTimestamp.getDate()
                    );
                    const todayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());

                    const differenceInDays = Math.floor(
                        (todayDate.getTime() - lastLoginDate.getTime()) / (1000 * 60 * 60 * 24)
                    );

                    if (differenceInDays === 1) {
                        streak = streak < 7 ? streak + 1 : 1; 
                    } else if (differenceInDays > 1) {
                        streak = 1;
                    }
                } else {
                    streak = 1; 
                }

                if (streak === previousStreak) {
                    userData.streakCompleted = previousStreakCompleted;
                } else {
                    userData.streakCompleted = false;
                }

                userData.streak = streak;
            }
        } catch (error) {
            console.error('Error:', error);
            userData.normalUser = false;
        }
    }

    try {
        await userDbRef.set(userData, { merge: true });
        console.log(`✅ Streak Updated: ${userData.streak}, Streak Completed: ${userData.streakCompleted}`);
    } catch (error) {
        console.error('Error setting user data:', error);
    }
};

export function getRequestIpAddress(req: functions.https.Request) {
    return req.headers['x-forwarded-for']?.toString().split(',')[0].trim() ?? '';
}

function checkForGoogle(input: string): boolean {
    const target = 'google';
    const lowerInput = input.toLowerCase();
    return lowerInput.includes(target);
}

export const getLatLonForIP = async (reqIp: string) => {
    try {
        const ipApiResponse = await axios.get(`${constant.ipApiBaseUrl}${reqIp}${constant.ipAPiCordQuery}`);

        if (ipApiResponse.data.status === 'success') {
            const { lat, lon } = ipApiResponse.data;
            return {
                lat: lat || '',
                lon: lon || ''
            };
        }

        return {
            lat: '',
            lon: ''
        };
    } catch (error) {
        console.error('Error retrieving IP location:', error);
        return {
            lat: '',
            lon: ''
        };
    }
};