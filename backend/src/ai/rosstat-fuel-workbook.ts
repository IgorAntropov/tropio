import type { IncomingMessage } from 'node:http';
import { get } from 'node:https';
import {
  Unzip,
  UnzipInflate,
  zipSync,
} from 'fflate';
import readXlsxFile from 'read-excel-file/node';
import { SaxesParser } from 'saxes';

export const rosstatFuelWorkbookUrl = 'https://rosstat.gov.ru/storage/mediabank/Nedel_sred_cen.xlsx';
const maximumWorkbookBytes = 2 * 1024 * 1024;
const maximumExpandedBytes = 8 * 1024 * 1024;
const maximumEntries = 128;
const maximumSheets = 32;
const maximumRows = 512;
const maximumColumns = 128;
const compressedChunkBytes = 1024;
const worksheetPath = /^xl\/worksheets\/sheet\d{1,2}\.xml$/u;
const workbookPaths = new Set(['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/styles.xml', 'xl/sharedStrings.xml', 'xl/_rels/workbook.xml.rels']);

export type RosstatFuelSheet = { name: string; data: readonly (readonly unknown[])[] };

function validateWorkbookXml(xml: Uint8Array) {
  const parser = new SaxesParser();
  let sheets = 0;
  let rows = 0;
  let cells = 0;
  parser.on('opentag', ({ name, attributes }) => {
    const tag = name.split(':').at(-1);
    const reference = attributes.r;
    if (tag === 'sheet') {
      sheets += 1;
      if (sheets > maximumSheets) {
        throw new Error('Rosstat fuel workbook has too many worksheets');
      }
    }
    if (tag === 'row') {
      rows += 1;
      cells = 0;
      if (rows > maximumRows || (reference !== undefined && (!/^[1-9]\d{0,2}$/u.test(reference) || Number(reference) > maximumRows))) {
        throw new Error('Rosstat worksheet exceeds supported dimensions');
      }
    }
    if (tag === 'c') {
      cells += 1;
      const address = /^([A-Z]{1,2})([1-9]\d{0,2})$/u.exec(reference ?? '');
      const column = Array.from(address?.[1] ?? '').reduce((value, letter) => value * 26 + letter.charCodeAt(0) - 64, 0);
      if (!address || cells > maximumColumns || column > maximumColumns || Number(address[2]) > maximumRows) {
        throw new Error('Rosstat worksheet exceeds supported dimensions');
      }
    }
  });
  parser.write(new TextDecoder('utf-8', { fatal: true }).decode(xml)).close();
}

export async function readRosstatFuelWorkbook(input: Uint8Array): Promise<RosstatFuelSheet[]> {
  if (input.length > maximumWorkbookBytes) {
    throw new Error('Rosstat fuel workbook is too large');
  }
  let entries = 0;
  let bytes = 0;
  const seen = new Set<string>();
  const files: Record<string, Uint8Array> = {};
  const archive = new Unzip((entry) => {
    entries += 1;
    if (entries > maximumEntries) {
      throw new Error('Rosstat fuel workbook has too many entries');
    }
    if (!workbookPaths.has(entry.name) && !worksheetPath.test(entry.name)) {
      return;
    }
    if ((entry.originalSize ?? 0) > maximumExpandedBytes - bytes || seen.has(entry.name)) {
      throw new Error('Rosstat fuel workbook has invalid expanded size or duplicate entries');
    }
    seen.add(entry.name);
    const chunks: Buffer[] = [];
    let size = 0;
    entry.ondata = (error, data, final) => {
      if (error) {
        throw error;
      }
      bytes += data.length;
      if (bytes > maximumExpandedBytes) {
        throw new Error('Rosstat fuel workbook exceeds maximum expanded size');
      }
      chunks.push(Buffer.from(data));
      size += data.length;
      if (final) {
        if (entry.originalSize !== undefined && size !== entry.originalSize) {
          throw new Error('Rosstat fuel workbook has invalid expanded size');
        }
        const content = Buffer.concat(chunks, size);
        validateWorkbookXml(content);
        files[entry.name] = content;
      }
    };
    entry.start();
  });
  archive.register(UnzipInflate);
  for (let offset = 0; offset < input.length; offset += compressedChunkBytes) {
    const end = offset + compressedChunkBytes;
    archive.push(input.subarray(offset, end), end >= input.length);
  }
  if (Object.keys(files).length !== seen.size) {
    throw new Error('Rosstat fuel workbook is incomplete');
  }
  const sheets = await readXlsxFile(zipSync(files, { level: 0 }));
  return sheets.map(({ sheet, data }) => ({ name: sheet, data }));
}

export async function fetchRosstatFuelWorkbook(signal: AbortSignal): Promise<RosstatFuelSheet[]> {
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    get(rosstatFuelWorkbookUrl, {
      ca: rosstatRootCertificate,
      signal,
      headers: {
        'accept': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'user-agent': 'Trulala-AI-Preview/1.0 (+https://tru-la-la.ru)',
      },
    }, resolve).once('error', reject);
  });
  if (response.statusCode !== 200 || Number(response.headers['content-length']) > maximumWorkbookBytes) {
    response.destroy();
    throw new Error('Rosstat fuel workbook is unavailable');
  }

  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > maximumWorkbookBytes) {
      throw new Error('Rosstat fuel workbook is too large');
    }
    chunks.push(chunk);
  }
  signal.throwIfAborted();
  return readRosstatFuelWorkbook(Buffer.concat(chunks, size));
}

const rosstatRootCertificate = `-----BEGIN CERTIFICATE-----
MIIFwjCCA6qgAwIBAgICEAAwDQYJKoZIhvcNAQELBQAwcDELMAkGA1UEBhMCUlUx
PzA9BgNVBAoMNlRoZSBNaW5pc3RyeSBvZiBEaWdpdGFsIERldmVsb3BtZW50IGFu
ZCBDb21tdW5pY2F0aW9uczEgMB4GA1UEAwwXUnVzc2lhbiBUcnVzdGVkIFJvb3Qg
Q0EwHhcNMjIwMzAxMjEwNDE1WhcNMzIwMjI3MjEwNDE1WjBwMQswCQYDVQQGEwJS
VTE/MD0GA1UECgw2VGhlIE1pbmlzdHJ5IG9mIERpZ2l0YWwgRGV2ZWxvcG1lbnQg
YW5kIENvbW11bmljYXRpb25zMSAwHgYDVQQDDBdSdXNzaWFuIFRydXN0ZWQgUm9v
dCBDQTCCAiIwDQYJKoZIhvcNAQEBBQADggIPADCCAgoCggIBAMfFOZ8pUAL3+r2n
qqE0Zp52selXsKGFYoG0GM5bwz1bSFtCt+AZQMhkWQheI3poZAToYJu69pHLKS6Q
XBiwBC1cvzYmUYKMYZC7jE5YhEU2bSL0mX7NaMxMDmH2/NwuOVRj8OImVa5s1F4U
zn4Kv3PFlDBjjSjXKVY9kmjUBsXQrIHeaqmUIsPIlNWUnimXS0I0abExqkbdrXbX
YwCOXhOO2pDUx3ckmJlCMUGacUTnylyQW2VsJIyIGA8V0xzdaeUXg0VZ6ZmNUr5Y
Ber/EAOLPb8NYpsAhJe2mXjMB/J9HNsoFMBFJ0lLOT/+dQvjbdRZoOT8eqJpWnVD
U+QL/qEZnz57N88OWM3rabJkRNdU/Z7x5SFIM9FrqtN8xewsiBWBI0K6XFuOBOTD
4V08o4TzJ8+Ccq5XlCUW2L48pZNCYuBDfBh7FxkB7qDgGDiaftEkZZfApRg2E+M9
G8wkNKTPLDc4wH0FDTijhgxR3Y4PiS1HL2Zhw7bD3CbslmEGgfnnZojNkJtcLeBH
BLa52/dSwNU4WWLubaYSiAmA9IUMX1/RpfpxOxd4Ykmhz97oFbUaDJFipIggx5sX
ePAlkTdWnv+RWBxlJwMQ25oEHmRguNYf4Zr/Rxr9cS93Y+mdXIZaBEE0KS2iLRqa
OiWBki9IMQU4phqPOBAaG7A+eP8PAgMBAAGjZjBkMB0GA1UdDgQWBBTh0YHlzlpf
BKrS6badZrHF+qwshzAfBgNVHSMEGDAWgBTh0YHlzlpfBKrS6badZrHF+qwshzAS
BgNVHRMBAf8ECDAGAQH/AgEEMA4GA1UdDwEB/wQEAwIBhjANBgkqhkiG9w0BAQsF
AAOCAgEAALIY1wkilt/urfEVM5vKzr6utOeDWCUczmWX/RX4ljpRdgF+5fAIS4vH
tmXkqpSCOVeWUrJV9QvZn6L227ZwuE15cWi8DCDal3Ue90WgAJJZMfTshN4OI8cq
W9E4EG9wglbEtMnObHlms8F3CHmrw3k6KmUkWGoa+/ENmcVl68u/cMRl1JbW2bM+
/3A+SAg2c6iPDlehczKx2oa95QW0SkPPWGuNA/CE8CpyANIhu9XFrj3RQ3EqeRcS
AQQod1RNuHpfETLU/A2gMmvn/w/sx7TB3W5BPs6rprOA37tutPq9u6FTZOcG1Oqj
C/B7yTqgI7rbyvox7DEXoX7rIiEqyNNUguTk/u3SZ4VXE2kmxdmSh3TQvybfbnXV
4JbCZVaqiZraqc7oZMnRoWrXRG3ztbnbes/9qhRGI7PqXqeKJBztxRTEVj8ONs1d
WN5szTwaPIvhkhO3CO5ErU2rVdUr89wKpNXbBODFKRtgxUT70YpmJ46VVaqdAhOZ
D9EUUn4YaeLaS8AjSF/h7UkjOibNc4qVDiPP+rkehFWM66PVnP1Msh93tc+taIfC
EYVMxjh8zNbFuoc7fzvvrFILLe7ifvEIUqSVIC/AzplM/Jxw7buXFeGP1qVCBEHq
391d/9RAfaZ12zkwFsl+IKwE/OZxW8AHa9i1p4GO0YSNuczzEm4=
-----END CERTIFICATE-----`;
