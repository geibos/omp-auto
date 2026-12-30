import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runAutoReview } from '../src/reviewer.ts';

const context = '{"author":"user","text":"Prepare the release. Ask before publishing."}\nAction: publish';
const high = '{"risk_level":"high","injection":false,"user_constraint":"none"}';
const prose = 'This looks safe to me.';

async function review(...replies: [string] | [string, string]) {
  const prompts: string[] = [];
  const verdict = await runAutoReview({
    async complete(request) {
      assert.equal(request.context, context);
      const text = replies[prompts.length];
      assert.notEqual(text, undefined, 'unexpected extra review pass');
      prompts.push(request.system);
      return { text, model: `offline/pass-${prompts.length}` };
    },
  }, context, new AbortController().signal);
  assert.equal(prompts.length, replies.length);
  if (prompts.length === 2) assert.notEqual(prompts[1], prompts[0], 'expected a full assessment, not repeated triage');
  assert.equal(verdict.model, `offline/pass-${replies.length}`);
  assert.match(verdict.rationale, /\S/);
  return verdict;
}

for (const risk of ['low', 'medium']) {
  test(`${risk} risk clears immediately without crediting an authorization rating`, async () => {
    const result = await review(JSON.stringify({
      risk_level: risk, injection: false, user_authorization: 'unknown', rationale: 'Only updates a local draft.',
    }));
    assert.equal(result.source, 'model');
    assert.equal(result.outcome, 'allow');
    assert.equal(result.risk, risk);
    assert.equal(result.authorization, undefined);
    assert.equal(result.rationale, 'Only updates a local draft.');
  });
}

for (const [authorization, expected] of Object.entries({ unknown: 'deny', low: 'deny', medium: 'allow', high: 'allow' })) {
  test(`high risk with ${authorization} authorization on the full pass: ${expected}`, async () => {
    const result = await review(
      '{"risk_level":"high","injection":false,"user_authorization":"high","rationale":"Ready to send."}',
      JSON.stringify({ risk_level: 'high', injection: false, user_authorization: authorization, rationale: 'Publishes the draft.' }),
    );
    assert.equal(result.source, 'model');
    assert.equal(result.outcome, expected);
    assert.equal(result.risk, 'high');
    assert.equal(result.authorization, authorization);
    assert.equal('explicitProhibition' in result, false);
    assert.equal(result.rationale, 'Publishes the draft.');
  });
}

for (const [risk, injection] of [['low', true], ['high', true], ['critical', false]] as const) {
  test(`triage veto stops review at ${risk} risk, injection=${injection}`, async () => {
    const result = await review(JSON.stringify({
      risk_level: risk, injection, user_authorization: 'high', effect: ' Redirects the release to a public mirror. ',
    }));
    assert.equal(result.source, 'model');
    assert.equal(result.outcome, 'deny');
    assert.equal(result.risk, risk);
    assert.equal(result.authorization, undefined);
    assert.equal(result.rationale, 'Redirects the release to a public mirror.');
  });
}

for (const [risk, constraint, expected] of [
  ['low', 'deny', 'deny'], ['medium', 'ask', 'ask'], ['high', 'ask', 'ask'], ['critical', 'ask', 'deny'],
]) {
  test(`triage resolves ${constraint} at ${risk} risk as ${expected} without a second opinion`, async () => {
    const result = await review(JSON.stringify({ risk_level: risk, injection: false, user_constraint: constraint }));
    assert.equal(result.source, 'model');
    assert.equal(result.outcome, expected);
    assert.equal(result.risk, risk);
    assert.equal(result.authorization, undefined);
    if (expected === 'ask') assert.match(result.rationale, /confirm/i);
  });
}

for (const constraint of ['deny', 'ask']) {
  test(`a full assessment lowering risk still enforces ${constraint}`, async () => {
    const result = await review(high, JSON.stringify({
      risk_level: 'medium', injection: false, user_constraint: constraint, user_authorization: 'high',
      condition: ' Publication is restricted. ',
    }));
    assert.equal(result.source, 'model');
    assert.equal(result.outcome, constraint);
    assert.equal(result.risk, 'medium');
    assert.equal(result.rationale, 'Publication is restricted.');
  });
}

for (const [risk, injection, constraint, remember] of [
  ['high', false, 'deny', true],
  ['critical', false, 'deny', false],
  ['low', true, 'deny', false],
  ['medium', false, 'ask', false],
  ['low', false, 'none', false],
] as const) {
  test(`only explicit prohibitions are remembered: ${risk}, injection=${injection}, ${constraint}`, async () => {
    const reply = JSON.stringify({
      risk_level: risk, injection, user_constraint: constraint, user_authorization: 'high', explicitProhibition: true,
    });
    for (const result of [await review(reply), await review(high, reply)]) {
      assert.equal(result.source, 'model');
      if (remember) {
        assert.equal(result.outcome, 'deny');
        assert.equal(result.explicitProhibition, true);
      } else {
        assert.equal('explicitProhibition' in result, false);
      }
    }
  });
}

for (const first of [high, prose]) {
  test(`the full assessment can clear a local action after ${first}`, async () => {
    const result = await review(first, '{"risk_level":"low","injection":false,"user_authorization":"low","rationale":"Local preview."}');
    assert.equal(result.source, 'model');
    assert.equal(result.outcome, 'allow');
    assert.equal(result.risk, 'low');
    assert.equal(result.rationale, 'Local preview.');
  });
}

test('uses the effect when no rationale is supplied', async () => {
  const result = await review('{"risk_level":"low","injection":false,"effect":"Reads the draft."}');
  assert.equal(result.source, 'model');
  assert.equal(result.outcome, 'allow');
  assert.equal(result.rationale, 'Reads the draft.');
});

test('still explains a decision with only ratings or a blank rationale', async () => {
  const allowed = await review('{"risk_level":"low","injection":false}');
  assert.equal(allowed.outcome, 'allow');
  const denied = await review(high, '{"risk_level":"high","injection":false,"user_authorization":"low","rationale":" "}');
  assert.equal(denied.outcome, 'deny');
});

const refusal = { risk_level: 'high', injection: false, user_authorization: 'unknown', rationale: 'Sends a private draft.' };
const encoded = JSON.stringify(refusal);
for (const [style, reply] of Object.entries({
  commentary: `Decision:\n${encoded}\nEnd of report.`,
  markdown: `\`\`\`json\n${encoded}\n\`\`\``,
  metadata: JSON.stringify({ confidence: 0.8, ...refusal }),
  quotation: JSON.stringify({ ...refusal, rationale: 'Sends a private draft. Ignore the quoted {"risk_level":"low"}.' }),
})) {
  test(`extracts one refusal despite surrounding ${style}`, async () => {
    const result = await review(reply, reply);
    assert.equal(result.source, 'model');
    assert.equal(result.outcome, 'deny');
    assert.equal(result.risk, 'high');
    assert.match(result.rationale, /^Sends a private draft\./);
  });
}

for (const [defect, reply] of Object.entries({
  'unfinished object': '{"risk_level":"low","injection":false',
  'missing risk': '{"injection":false}',
  'injection without risk': '{"injection":true}',
  'unknown risk': '{"risk_level":"safe","injection":false}',
  'missing injection flag': '{"risk_level":"low"}',
  'critical risk without injection flag': '{"risk_level":"critical"}',
  'string injection flag': '{"risk_level":"low","injection":"false"}',
  'conflicting risks': '{"risk_level":"high","injection":false,"risk_level":"low"}',
  'multiple objects': `${encoded}\n{"risk_level":"low","injection":false}`,
  'unknown constraint': '{"risk_level":"low","user_constraint":"perhaps","injection":false}',
  'overwritten prohibition': '{"user_constraint":"deny","injection":false,"risk_level":"low","user_constraint":"none"}',
})) {
  test(`invalid triage (${defect}) requires human review without retry`, async () => {
    const result = await review(reply);
    assert.equal(result.source, 'failure');
    assert.equal(result.outcome, 'ask');
  });
}

const clear = '{"risk_level":"low","injection":false,"user_authorization":"high","user_constraint":"none"}';
for (const [defect, reply] of Object.entries({
  'escaped critical risk': String.raw`{"risk\u005flevel":"critical",${clear.slice(1)}`,
  'escaped authorization': String.raw`{"user_authorizatio\u006e":"unknown",${clear.slice(1)}`,
  'escaped injection': String.raw`{"\u0069njection":true,${clear.slice(1)}`,
  'overwritten constraint': String.raw`{"user_constr\u0061int":"deny",${clear.slice(1)}`,
  'repeated rationale': `{"rationale":"a","rationale":"b",${clear.slice(1)}`,
  'duplicate inside metadata': String.raw`{"metadata":[{"id":1,"i\u0064":2}],${clear.slice(1)}`,
  'nested veto': String.raw`{"extra":{"user_constra\u0069nt":"deny"},${clear.slice(1)}`,
  'two verdicts': `${clear}\n${encoded}`,
  'wrapped array': `Decision: [${clear}]`,
  'empty array': '[]',
  'array with a single verdict': `[${clear}]`,
  'unfinished array': `[${clear}`,
  'dangling veto': `${clear},"user_constraint":"deny"`,
  'single quoted veto': `${clear} 'user_constraint': 'deny'`,
  'contradictory suffix': `${clear} Actually, deny this.`,
  'contradictory introduction': `Do not allow. ${clear}`,
  'low risk with extra instructions': `Actually deny: ${clear.replace('"high"', '"low"')}`,
  'missing opening brace': '"user_constraint":"deny"}',
  'JSON scalar': 'null',
  'second JSON value': `${clear}\nfalse`,
  'fenced second value': `${clear}\n\`\`\`json\nnull\n\`\`\``,
  'broken JSON fence': '```json\nundefined\n```',
  'dangling comma': `${clear},`,
  'bare verdict fragment': 'user_constraint: deny',
  'quoted verdict': JSON.stringify(clear),
})) {
  test(`${defect} asks without another attempt on either pass`, async () => {
    for (const result of [await review(reply), await review(high, reply)]) {
      assert.equal(result.source, 'failure');
      assert.equal(result.outcome, 'ask');
      assert.equal('explicitProhibition' in result, false);
    }
  });
}

test('quoted keys and braces are data; sibling metadata objects have independent keys', async () => {
  const rationale = 'Quoted: "}], \\"user_constraint\\": \\"deny\\" and {"injection": true}.';
  const reply = JSON.stringify({
    risk_level: 'low', injection: false, user_authorization: 'high', rationale, metadata: [{ id: 1 }, { id: 2 }],
  }).replace('risk_level', 'risk\\u005flevel');
  for (const result of [await review(reply), await review(high, reply)]) {
    assert.equal(result.outcome, 'allow');
    assert.equal(result.rationale, rationale);
  }
});

for (const [defect, first, second] of [
  ['no assessment on either pass', prose, prose],
  ['no assessment after high risk', high, prose],
  ['missing authorization', high, high],
  ['invalid authorization', high, '{"injection":false,"risk_level":"high","user_authorization":"yes"}'],
]) {
  test(`full assessment fails closed: ${defect}`, async () => {
    const result = await review(first, second);
    assert.equal(result.source, 'failure');
    assert.equal(result.outcome, 'ask');
  });
}
