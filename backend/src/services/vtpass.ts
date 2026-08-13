/**
 * VTPass service — Nigerian bill fulfilment
 * Docs: https://vtpass.com/api
 *
 * Supports: airtime, data, electricity (all 11 DisCos), cable TV (DSTV/GOTV/Startimes)
 */

import axios from 'axios';
import { createHash } from 'crypto';
import { config } from '../config';

export type BillType = 'airtime' | 'data' | 'electricity' | 'cable';

export interface AirtimePayload {
  type: 'airtime';
  network: 'mtn' | 'airtel' | 'glo' | '9mobile';
  phone: string;
  amount: number; // NGN
}

export interface DataPayload {
  type: 'data';
  network: 'mtn' | 'airtel' | 'glo' | '9mobile';
  phone: string;
  planCode: string; // e.g. "mtn-data-bundle-500"
}

export interface ElectricityPayload {
  type: 'electricity';
  disco: string; // e.g. "ikeja-electric", "eko-electric"
  meterNumber: string;
  meterType: 'prepaid' | 'postpaid';
  amount: number; // NGN
}

export interface CablePayload {
  type: 'cable';
  provider: 'dstv' | 'gotv' | 'startimes';
  smartCardNumber: string;
  planCode: string;
}

export type BillPayload =
  | AirtimePayload
  | DataPayload
  | ElectricityPayload
  | CablePayload;

export interface VTPassResponse {
  code: string;
  response_description: string;
  requestId: string;
  amount: string;
  transaction: {
    status: string;
    product_name: string;
    transactionId: string;
    type: string;
    created_at: string;
  };
}

// VTPass serviceID mapping
const SERVICE_IDS: Record<string, string> = {
  // Airtime
  'airtime:mtn': 'mtn',
  'airtime:airtel': 'airtel',
  'airtime:glo': 'glo',
  'airtime:9mobile': 'etisalat',
  // Data
  'data:mtn': 'mtn-data',
  'data:airtel': 'airtel-data',
  'data:glo': 'glo-data',
  'data:9mobile': 'etisalat-data',
  // Electricity
  'electricity:ikeja-electric': 'ikeja-electric',
  'electricity:eko-electric': 'eko-electric',
  'electricity:abuja-electric': 'abuja-electric',
  'electricity:kano-electric': 'kano-electric',
  'electricity:port-harcourt-electric': 'phed',
  'electricity:jos-electric': 'jos-electric',
  'electricity:kaduna-electric': 'kaduna-electric',
  'electricity:enugu-electric': 'enugu-electric',
  'electricity:ibadan-electric': 'ibadan-electric',
  'electricity:benin-electric': 'benin-electric',
  'electricity:yola-electric': 'yola-electric',
  // Cable
  'cable:dstv': 'dstv',
  'cable:gotv': 'gotv',
  'cable:startimes': 'startimes',
};

function generateRequestId(): string {
  const date = new Date();
  const timestamp = date
    .toISOString()
    .replace(/[-T:.Z]/g, '')
    .slice(0, 15);
  const random = Math.random().toString(36).substring(2, 8).toUpperCase();
  return `SORTAM${timestamp}${random}`;
}

function generateHash(requestId: string): string {
  return createHash('sha512')
    .update(
      config.vtpass.publicKey +
        requestId +
        config.vtpass.secretKey
    )
    .digest('hex');
}

async function post(endpoint: string, body: Record<string, unknown>) {
  const response = await axios.post(
    `${config.vtpass.baseUrl}${endpoint}`,
    body,
    {
      headers: {
        'api-key': config.vtpass.apiKey,
        'public-key': config.vtpass.publicKey,
        'Content-Type': 'application/json',
      },
    }
  );
  return response.data as VTPassResponse;
}

export async function fulfillBill(
  payload: BillPayload
): Promise<VTPassResponse> {
  const requestId = generateRequestId();
  const hash = generateHash(requestId);

  switch (payload.type) {
    case 'airtime': {
      const serviceId = SERVICE_IDS[`airtime:${payload.network}`];
      return post('/pay', {
        request_id: requestId,
        serviceID: serviceId,
        amount: payload.amount,
        phone: payload.phone,
        hash,
      });
    }

    case 'data': {
      const serviceId = SERVICE_IDS[`data:${payload.network}`];
      return post('/pay', {
        request_id: requestId,
        serviceID: serviceId,
        billersCode: payload.phone,
        variation_code: payload.planCode,
        phone: payload.phone,
        hash,
      });
    }

    case 'electricity': {
      const serviceId = SERVICE_IDS[`electricity:${payload.disco}`];
      return post('/pay', {
        request_id: requestId,
        serviceID: serviceId,
        billersCode: payload.meterNumber,
        variation_code: payload.meterType,
        amount: payload.amount,
        phone: '08000000000', // placeholder — not required for electricity
        hash,
      });
    }

    case 'cable': {
      const serviceId = SERVICE_IDS[`cable:${payload.provider}`];
      return post('/pay', {
        request_id: requestId,
        serviceID: serviceId,
        billersCode: payload.smartCardNumber,
        variation_code: payload.planCode,
        phone: '08000000000',
        hash,
      });
    }
  }
}

export async function verifyMeter(
  disco: string,
  meterNumber: string,
  meterType: 'prepaid' | 'postpaid'
) {
  const serviceId = SERVICE_IDS[`electricity:${disco}`];
  const response = await axios.post(
    `${config.vtpass.baseUrl}/merchant-verify`,
    {
      billersCode: meterNumber,
      serviceID: serviceId,
      type: meterType,
    },
    {
      headers: {
        'api-key': config.vtpass.apiKey,
        'public-key': config.vtpass.publicKey,
      },
    }
  );
  return response.data;
}

export async function verifySmartCard(provider: string, smartCardNumber: string) {
  const serviceId = SERVICE_IDS[`cable:${provider}`];
  const response = await axios.post(
    `${config.vtpass.baseUrl}/merchant-verify`,
    {
      billersCode: smartCardNumber,
      serviceID: serviceId,
    },
    {
      headers: {
        'api-key': config.vtpass.apiKey,
        'public-key': config.vtpass.publicKey,
      },
    }
  );
  return response.data;
}

export async function getDataPlans(network: 'mtn' | 'airtel' | 'glo' | '9mobile') {
  const serviceId = SERVICE_IDS[`data:${network}`];
  const response = await axios.get(
    `${config.vtpass.baseUrl}/service-variations?serviceID=${serviceId}`,
    {
      headers: { 'api-key': config.vtpass.apiKey },
    }
  );
  return response.data;
}
