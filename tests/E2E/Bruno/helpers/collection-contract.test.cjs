// Copyright (c) MyAIAgent. All rights reserved.
// Guards the checked-in Bruno collection against silent API or fixture coverage drift.

const { test } = require('node:test');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const { readFileSync, existsSync, statSync, readdirSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { bruToJsonV2 } = require('@usebruno/lang');

const collection = resolve(__dirname, '..');
const repository = resolve(collection, '..', '..', '..');
const openapi = JSON.parse(readFileSync(join(repository, 'src/Services/Gateway/MyAIAgent.Gateway.Client/OpenApi/openapi.json')));
const coverage = JSON.parse(readFileSync(join(collection, 'api-coverage.json')));
const fixtures = JSON.parse(readFileSync(join(collection, 'fixtures/manifest.json')));

function operationKeys() {
  return Object.entries(openapi.paths).flatMap(([path, methods]) =>
    Object.keys(methods).filter(method => ['get', 'post', 'put', 'delete', 'patch', 'options'].includes(method))
      .map(method => `${method.toUpperCase()} ${path}`));
}

function requestPath(url) {
  return url.replace(/^\{\{[^}]+\}\}/, '').split('?')[0].replace(/\/\{\{[^}]+\}\}/g, '/{id}');
}

test('collection maps every Gateway OpenAPI operation to a parsed Bruno request', () => {
  // Arrange
  const expected = operationKeys().sort();
  const listed = Object.keys(coverage).sort();

  // Act
  const mapped = Object.entries(coverage).flatMap(([operation, files]) => files.map(file => {
    const path = join(collection, file);
    assert.ok(existsSync(path), `${file} missing`);
    const request = bruToJsonV2(readFileSync(path, 'utf8'));
    return { operation, file, request };
  }));

  // Assert
  assert.equal(expected.length, 18);
  assert.deepEqual(listed, expected);
  for (const { operation, file, request } of mapped) {
    const actual = `${request.http.method.toUpperCase()} ${requestPath(request.http.url)}`;
    assert.equal(actual, operation, `${file} targets wrong operation`);
    assert.match(request.docs ?? '', /MyAIAgent \| E2E/, `${file} lacks signature`);
    assert.match(request.tests ?? '', /\/\/ Arrange[\s\S]*\/\/ Act[\s\S]*\/\/ Assert/, `${file} lacks AAA assertions`);
    assert.match(request.tests ?? '', /test\(/, `${file} lacks an executable test`);
    if (request.http.url.includes('/sse/')) {
      assert.ok(!request.headers?.some(header => header.enabled && header.name.toLowerCase() === 'accept' && header.value.toLowerCase() === 'text/event-stream'), `${file} would be skipped by Bruno CLI`);
    }
  }
  const allFiles = readdirSync(collection).filter(name => name.endsWith('.bru') && name !== 'collection.bru');
  assert.ok(allFiles.length > mapped.length, 'supplemental and negative cases are missing');
  for (const file of allFiles) {
    const request = bruToJsonV2(readFileSync(join(collection, file), 'utf8'));
    assert.match(request.docs ?? '', /MyAIAgent \| E2E/, `${file} lacks signature`);
    assert.match(request.tests ?? '', /\/\/ Arrange[\s\S]*\/\/ Act[\s\S]*\/\/ Assert/, `${file} lacks AAA assertions`);
    assert.match(request.tests ?? '', /test\(/, `${file} lacks an executable test`);
  }
});

test('positive fixtures are real files within the F0 byte limit and negative fixtures exceed a documented F0 bound', () => {
  // Arrange
  const maximumBytes = 4 * 1024 * 1024;
  const knownMagic = {
    '.pdf': bytes => bytes.subarray(0, 5).toString() === '%PDF-',
    '.png': bytes => bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
    '.jpg': bytes => bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')),
    '.tiff': bytes => ['49492a00', '4d4d002a'].includes(bytes.subarray(0, 4).toString('hex')),
    '.bmp': bytes => bytes.subarray(0, 2).toString() === 'BM',
    '.heic': bytes => bytes.subarray(4, 12).toString().startsWith('ftyp'),
    '.docx': bytes => bytes.subarray(0, 2).toString() === 'PK',
    '.xlsx': bytes => bytes.subarray(0, 2).toString() === 'PK',
    '.pptx': bytes => bytes.subarray(0, 2).toString() === 'PK',
    '.html': bytes => bytes.toString().includes('<html>'),
  };

  // Act
  const records = fixtures.map(fixture => {
    const path = join(collection, 'fixtures', fixture.file);
    assert.ok(existsSync(path), `${fixture.file} missing`);
    return { ...fixture, bytes: readFileSync(path), size: statSync(path).size };
  });

  // Assert
  for (const record of records) {
    const extension = `.${record.file.split('.').pop()}`;
    assert.ok(knownMagic[extension](record.bytes), `${record.file} invalid magic`);
    if (!record.f0Reject) assert.ok(record.size <= maximumBytes, `${record.file} unexpectedly exceeds F0`);
    if (record.f0Reject) assert.ok(record.size > maximumBytes || record.pages.length > 2, `${record.file} does not breach F0`);
  }
  const scan = records.find(record => record.file === 'scan-two-page.pdf');
  assert.deepEqual(scan.pages, [1, 2]);
  assert.deepEqual(scan.pageMarkers, { '1': 'Bruno Cedar Pearl', '2': 'Bruno Violet Lantern' });
  assert.equal((scan.bytes.toString('latin1').match(/\/Type \/Page \/Parent/g) ?? []).length, 2);
});


test('collection_WhenApiManifestIsRequired_ShouldNotExcludeItFromGit', () => {
  // Arrange
  const manifestPath = join(collection, 'api-coverage.json');

  // Act
  const result = spawnSync('git', ['check-ignore', '--no-index', '--', manifestPath], {
    cwd: repository, encoding: 'utf8',
  });

  // Assert
  assert.equal(result.status, 1, 'The required API coverage manifest must not match Git ignore rules.');
  assert.equal(result.error, undefined);
});
