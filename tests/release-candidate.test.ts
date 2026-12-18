import assert from 'node:assert/strict';
import test from 'node:test';
import example from '../docs/schemas/business-media-blueprint-v1.example.json' with { type: 'json' };
import { parseBlueprint } from '../lib/stage/blueprint.ts';
import { cbrUrl, convertMinor, parseCbrUsd, rateText, verifiedRateSource } from '../lib/stage/currency.ts';
import { minorText } from '../lib/stage/storytelling.ts';

test('imports a full Blueprint as a strategy with a staged week and operational brand and series defaults',()=>{
  const content=parseBlueprint(JSON.stringify(example));
  assert.equal(content.blueprint_schema,'1');
  assert.equal(content.mission,example.strategy.mission);
  assert.equal(content.voice,example.brandBook.toneOfVoice);
  assert.equal(content.growth,example.growth.adaptive);
  assert.deepEqual(content.blueprint_week,example.weeklyPlan.entries);
  assert.deepEqual(content.blueprint_series,example.series);
  assert.ok(Array.isArray(content.blueprint_brand)&&content.blueprint_brand[0].midnight===example.brandBook.palette.midnight);
});

test('rejects unknown schema fields and a week against an unknown segment or invalid date',()=>{
  assert.throws(()=>parseBlueprint(JSON.stringify({...example,schemaVersion:2})),/Schema/);
  assert.throws(()=>parseBlueprint(JSON.stringify({...example,currency:{...example.currency,rate:'101.6797'}})),/Schema/);
  const draft=structuredClone(example);
  draft.weeklyPlan.entries[0].segment='Unrelated';
  assert.throws(()=>parseBlueprint(JSON.stringify(draft)),/связи/);
  draft.weeklyPlan.entries[0].segment=example.weeklyPlan.entries[0].segment;
  draft.weeklyPlan.start='2024-02-31';
  assert.throws(()=>parseBlueprint(JSON.stringify(draft)),/дату/);
});

test('uses the official CBR effective date and reconciles the reciprocal at minor-unit precision',()=>{
  // Historical USD quotes verified against CBR XML on 29 Dec 2024 and 10 Jan 2025.
  const xml='<ValCurs Date="29.12.2024"><Valute ID="R01235"><CharCode>USD</CharCode><Nominal>1</Nominal><Value>101,6797</Value></Valute></ValCurs>';
  assert.deepEqual(parseCbrUsd(xml,'2024-12-29'),{rate_date:'2024-12-29',rub_per_usd:'101.6797',source_url:cbrUrl('2024-12-29')});
  assert.throws(()=>parseCbrUsd(xml,'2024-12-28'),/ЦБ РФ/);
  assert.throws(()=>parseCbrUsd(xml.replace('USD','EUR'),'2024-12-29'),/ЦБ РФ/);
  assert.throws(()=>rateText('0.00'),/положительный/);
  assert.equal(verifiedRateSource(cbrUrl('2025-01-10')),cbrUrl('2025-01-10'));
  assert.throws(()=>verifiedRateSource('http://www.cbr.ru/'),/HTTPS/);
  const rub=convertMinor(BigInt(1000000),'USD','RUB','101.6797');
  assert.equal(rub,BigInt(101679700));
  assert.equal(convertMinor(rub,'RUB','USD','101.6797'),BigInt(1000000));
  assert.equal(convertMinor(BigInt(-50),'RUB','USD','101.6797'),BigInt(0));
  assert.equal(convertMinor(BigInt(-51),'RUB','USD','101.6797'),BigInt(-1));
  assert.equal(minorText('-987654321999999999999'),'-9876543219999999999.99');
});
