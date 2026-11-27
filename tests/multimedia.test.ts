import assert from 'node:assert/strict';
import test from 'node:test';
import { emptyBoard, emptyScene, issues, parseBoard, ratio, storyPrompt } from '../lib/production/multimedia.ts';

test('canonical storyboard imports only explicit scene fields and rejects unsafe sources and duplicate ids',()=>{
  const board=emptyBoard();
  const imported=parseBoard(JSON.stringify({...board,privateAmount:'123',scenes:[{...emptyScene('a'),privateAmount:'123'}]}));
  assert.deepEqual(Object.keys(imported),Object.keys(board));
  assert.equal('privateAmount' in imported.scenes[0],false);
  for(const patch of [{source:'https://user:password@example.test/hidden'}, {zoom:4}, {asset:'https://example.test/photo'}]) {
    assert.throws(()=>parseBoard(JSON.stringify({...board,scenes:[{...emptyScene('a'),...patch}]})));
  }
  assert.throws(()=>parseBoard(JSON.stringify({...board,scenes:[emptyScene('same'),emptyScene('same')]})));
});
test('flags missing assets and poor contrast before visual approval',()=>{
  const board=emptyBoard();
  board.palette={...board.palette,paper:'#111111'};
  assert.equal(issues(board,[]).length,3);
  assert.ok(ratio('#F4F1E8','#142433')>4.5);
  assert.match(storyPrompt('en'),/English/);
  const projectBrand={...emptyBoard(),brandVersion:12,palette:{...emptyBoard().palette,accent:'#305090'}};
  assert.deepEqual(JSON.parse(storyPrompt('en',projectBrand)).schema,projectBrand);
});

test('a saved first-edition storyboard stays on its original layout until explicitly changed',()=>{
  const board=emptyBoard();
  assert.equal(parseBoard(JSON.stringify(board)).edition,'field-notes');
  const old={...board,edition:undefined};
  assert.equal(parseBoard(JSON.stringify(old)).edition,undefined);
  assert.throws(()=>parseBoard(JSON.stringify({...board,edition:'unknown'})));
});
