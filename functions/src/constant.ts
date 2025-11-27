import * as functions from 'firebase-functions';

export const appName: string = 'Cash Bear';
export const appNameSH: string = 'CB';
export const dailyMaxPayout: number = 1;
export const referrerCommision: number = 0.5;
export const batchSize: number = 5000;

export const dailyEnergyLimit: number = 50;
export const payoutEnergyRequired: number = 15;

export interface NotificationType {
    title: string;
    body: string;
};

const config = functions.config();

const ipKey = config.ip.key;
export const adminEmail: string = config.admin.email;
export const secureKey = config.secure.key;
export const payoutKey = config.payout.key;
export const pubscaleKey = config.pubscale.key;
export const cpxKey = config.cpx.key;
export const bitlabsKey = config.bitlabs.key;
export const timewallKey = config.timewall.key;
export const adjoekey = config.adjoe.key;
export const toroxkey = config.torox.key;
export const mysteryKey = config.mystery.key;

export const ipApiBaseUrl: string = 'https://pro.ip-api.com/json/';
export const ipApiQuery: string = `?key=${ipKey}&fields=149016`;
export const ipAPiCordQuery: string = `?key=${ipKey}&fields=16576`;

export const xdGooglePlayPid: number = 48801;
export const xdPaypalPid: number = 58832;
export const xdDanaPid: number = 54670;
export const xdGCashPid: number = 49900;
export const xdTouchNGoPid: number = 52119;
export const xdAmazonPid: number = 58966;
export const xdFlipkartPid: number = 1007;
export const xdPhonePePid: number = 49609;

const paymentServerBaseUrl = 'https://payouts.adzeagle.com/api/v1';
const paymentEndPoints = {
    xoxoday: {
        request: `${paymentServerBaseUrl}/handle-transactions/xoxoday`,
        status: `${paymentServerBaseUrl}/payment-status/xoxoday`,
    },
    cashfree: {
        request: `${paymentServerBaseUrl}/handle-transactions/cashfree`,
        status: `${paymentServerBaseUrl}/payment-status/cashfree`,
    },
};
export const { xoxoday, cashfree } = paymentEndPoints;

export const reviewTaskUrl = 'http://64.227.132.79/api/checkReviewTask';

export const timewallServerIp: string = '173.44.49.203';
export const pubscaleServerIp: string = '34.100.236.68';
export const toroxServerIp: string = '54.175.173.245';
export const notikServerIp: string = '192.53.121.112';
export const cpxServerIpList: readonly string[] = [
    '188.40.3.73',
    '2a01:4f8:d0a:30ff::2',
    '157.90.97.92',
];
export const adscendMediaServerIpList: readonly string[] = [
    '54.204.57.82',
    '52.117.122.183',
    '52.117.127.192',
    '52.117.121.196',
];
export const adjoeServerIpList: readonly string[] = [
    '3.121.65.44',
    '18.185.166.67',
    '52.29.52.48'
];