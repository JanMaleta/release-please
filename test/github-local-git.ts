// Copyright 2024 Google LLC
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//      http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import {expect} from 'chai';
import {afterEach, beforeEach, describe, it} from 'mocha';
import * as sinon from 'sinon';
import {execSync} from 'child_process';

import {GitHub} from '../src/github';

const fetch = require('node-fetch');
const sandbox = sinon.createSandbox();

describe('GitHub Local Git Mode', () => {
  let github: GitHub;
  let execSyncStub: sinon.SinonStub;

  beforeEach(async () => {
    // Create GitHub instance but don't enable local git mode automatically
    github = await GitHub.create({
      owner: 'fake',
      repo: 'fake',
      defaultBranch: 'main',
      fetch,
    });

    // Stub execSync to mock git commands
    execSyncStub = sandbox.stub(require('child_process'), 'execSync');
  });

  afterEach(() => {
    sandbox.restore();
  });

  describe('enableLocalGitMode', () => {
    it('should enable local git mode', () => {
      github.enableLocalGitMode();
      // Check that the flag is set (we'd need to expose it or test behavior)
      // For now, we test the behavior by checking if git commands are called
    });
  });

  describe('mergeCommitsLocal', () => {
    it('should fetch merge commits using local git', async () => {
      // Mock git log output for merge commits
      const gitLogOutput = `abc123|Merge pull request #123 from feature/test
Test merge commit

Added new feature
|||def456|Merge pull request #124 from feature/another
Another merge commit

Fixed bug
|||`;

      execSyncStub.withArgs(sinon.match(/git log --merges/)).returns(gitLogOutput);
      execSyncStub.withArgs(sinon.match(/git diff-tree/)).returns('file1.txt\nfile2.js\n');

      github.enableLocalGitMode();

      const commits = [];
      for await (const commit of github.mergeCommitIterator('main', { maxResults: 2 })) {
        commits.push(commit);
      }

      expect(commits).to.have.length(2);
      expect(commits[0].sha).to.equal('abc123');
      expect(commits[0].message).to.include('Merge pull request #123');
      expect(commits[0].pullRequest?.number).to.equal(123);
      expect(commits[1].sha).to.equal('def456');
      expect(commits[1].pullRequest?.number).to.equal(124);
    });

    it('should handle commits with PR references in parentheses', async () => {
      const gitLogOutput = `abc123|feat: add new feature (#125)
This is a squash merge commit

Details about the feature
|||`;

      execSyncStub.withArgs(sinon.match(/git log --merges/)).returns(gitLogOutput);

      github.enableLocalGitMode();

      const commits = [];
      for await (const commit of github.mergeCommitIterator('main', { maxResults: 1 })) {
        commits.push(commit);
      }

      expect(commits).to.have.length(1);
      expect(commits[0].sha).to.equal('abc123');
      expect(commits[0].pullRequest?.number).to.equal(125);
      expect(commits[0].pullRequest?.title).to.equal('feat: add new feature (#125)');
    });

    it('should handle commits without PR information', async () => {
      const gitLogOutput = `abc123|Direct commit to main
No PR associated with this commit
|||`;

      execSyncStub.withArgs(sinon.match(/git log --merges/)).returns(gitLogOutput);

      github.enableLocalGitMode();

      const commits = [];
      for await (const commit of github.mergeCommitIterator('main', { maxResults: 1 })) {
        commits.push(commit);
      }

      expect(commits).to.have.length(1);
      expect(commits[0].sha).to.equal('abc123');
      expect(commits[0].pullRequest).to.be.undefined;
    });

    it('should backfill files when requested', async () => {
      const gitLogOutput = `abc123|Merge pull request #123 from feature/test
Test merge commit
|||`;

      const gitFilesOutput = `src/file1.ts
src/file2.js
README.md`;

      execSyncStub.withArgs(sinon.match(/git log --merges/)).returns(gitLogOutput);
      execSyncStub.withArgs(sinon.match(/git diff-tree/)).returns(gitFilesOutput);

      github.enableLocalGitMode();

      const commits = [];
      for await (const commit of github.mergeCommitIterator('main', {
        maxResults: 1,
        backfillFiles: true
      })) {
        commits.push(commit);
      }

      expect(commits).to.have.length(1);
      expect(commits[0].files).to.deep.equal(['src/file1.ts', 'src/file2.js', 'README.md']);
      expect(commits[0].pullRequest?.files).to.deep.equal(['src/file1.ts', 'src/file2.js', 'README.md']);
    });

    it('should handle pagination correctly', async () => {
      // First page (skip=0, max-count=10)
      const gitLogOutput1 = Array.from({length: 10}, (_, i) =>
        `commit${i}|Merge pull request #${100 + i} from feature/test${i}\nCommit ${i}\n|||`
      ).join('');

      // Second page (skip=10, max-count=10)
      const gitLogOutput2 = Array.from({length: 5}, (_, i) =>
        `commit${i + 10}|Merge pull request #${110 + i} from feature/test${i + 10}\nCommit ${i + 10}\n|||`
      ).join('');

      execSyncStub.withArgs(sinon.match(/--skip=0/)).returns(gitLogOutput1);
      execSyncStub.withArgs(sinon.match(/--skip=10/)).returns(gitLogOutput2);

      github.enableLocalGitMode();

      const commits = [];
      for await (const commit of github.mergeCommitIterator('main', { maxResults: 15 })) {
        commits.push(commit);
      }

      expect(commits).to.have.length(15);
      expect(commits[0].sha).to.equal('commit0');
      expect(commits[9].sha).to.equal('commit9');
      expect(commits[10].sha).to.equal('commit10');
      expect(commits[14].sha).to.equal('commit14');
    });

    it('should handle empty git output', async () => {
      execSyncStub.withArgs(sinon.match(/git log --merges/)).returns('');

      github.enableLocalGitMode();

      const commits = [];
      for await (const commit of github.mergeCommitIterator('main', { maxResults: 10 })) {
        commits.push(commit);
      }

      expect(commits).to.have.length(0);
    });

    it('should handle git command errors gracefully', async () => {
      execSyncStub.withArgs(sinon.match(/git log --merges/)).throws(new Error('Git command failed'));

      github.enableLocalGitMode();

      const commits = [];
      for await (const commit of github.mergeCommitIterator('main', { maxResults: 10 })) {
        commits.push(commit);
      }

      expect(commits).to.have.length(0);
    });

    it('should extract labels from commit messages', async () => {
      const gitLogOutput = `abc123|Merge pull request #123 from feature/test
[bug][urgent] Fix critical issue

Details about the fix
|||`;

      execSyncStub.withArgs(sinon.match(/git log --merges/)).returns(gitLogOutput);

      github.enableLocalGitMode();

      const commits = [];
      for await (const commit of github.mergeCommitIterator('main', { maxResults: 1 })) {
        commits.push(commit);
      }

      expect(commits).to.have.length(1);
      expect(commits[0].pullRequest?.labels).to.deep.equal(['bug', 'urgent']);
    });

    it('should extract branch information from merge commits', async () => {
      const gitLogOutput = `abc123|Merge pull request #123 from someuser/feature-branch
Add new feature

Implementation details
|||`;

      execSyncStub.withArgs(sinon.match(/git log --merges/)).returns(gitLogOutput);

      github.enableLocalGitMode();

      const commits = [];
      for await (const commit of github.mergeCommitIterator('main', { maxResults: 1 })) {
        commits.push(commit);
      }

      expect(commits).to.have.length(1);
      expect(commits[0].pullRequest?.headBranchName).to.equal('feature-branch');
      expect(commits[0].pullRequest?.baseBranchName).to.equal('main');
    });
  });

  describe('getCommitFilesLocal', () => {
    it('should handle file listing errors gracefully', async () => {
      const gitLogOutput = `abc123|Merge pull request #123 from feature/test
Test commit
|||`;

      execSyncStub.withArgs(sinon.match(/git log --merges/)).returns(gitLogOutput);
      execSyncStub.withArgs(sinon.match(/git diff-tree/)).throws(new Error('File listing failed'));

      github.enableLocalGitMode();

      const commits = [];
      for await (const commit of github.mergeCommitIterator('main', {
        maxResults: 1,
        backfillFiles: true
      })) {
        commits.push(commit);
      }

      expect(commits).to.have.length(1);
      expect(commits[0].files).to.deep.equal([]);
    });

    it('should filter out empty file names', async () => {
      const gitLogOutput = `abc123|Test commit
|||`;

      const gitFilesOutput = `file1.txt

file2.js
\n`;

      execSyncStub.withArgs(sinon.match(/git log --merges/)).returns(gitLogOutput);
      execSyncStub.withArgs(sinon.match(/git diff-tree/)).returns(gitFilesOutput);

      github.enableLocalGitMode();

      const commits = [];
      for await (const commit of github.mergeCommitIterator('main', {
        maxResults: 1,
        backfillFiles: true
      })) {
        commits.push(commit);
      }

      expect(commits).to.have.length(1);
      expect(commits[0].files).to.deep.equal(['file1.txt', 'file2.js']);
    });
  });

  describe('commitsSince with local git', () => {
    it('should find commits until a condition is met', async () => {
      const gitLogOutput = `commit1|First commit
|||commit2|Second commit
|||commit3|Third commit
|||`;

      execSyncStub.withArgs(sinon.match(/git log --merges/)).returns(gitLogOutput);

      github.enableLocalGitMode();

      const commits = await github.commitsSince('main', (commit) => {
        return commit.sha === 'commit2';
      });

      expect(commits).to.have.length(1);
      expect(commits[0].sha).to.equal('commit1');
    });
  });

  describe('environment variable integration', () => {
    it('should not enable local git mode in test environment', async () => {
      // Temporarily set the environment variable
      const originalEnv = process.env.RELEASE_PLEASE_USE_LOCAL_GIT;
      const originalTestEnv = process.env.ENVIRONMENT;

      process.env.RELEASE_PLEASE_USE_LOCAL_GIT = 'true';
      process.env.ENVIRONMENT = 'test';

      try {
        const testGithub = await GitHub.create({
          owner: 'fake',
          repo: 'fake',
          defaultBranch: 'main',
          fetch,
        });

        // The git command should not be called since local mode should be disabled in tests
        execSyncStub.withArgs(sinon.match(/git log/)).throws(new Error('Should not call git in test'));

        // This should use the normal GraphQL path (which would fail without proper mocking)
        // but won't call execSync
        const commits = [];
        try {
          for await (const commit of testGithub.mergeCommitIterator('main', { maxResults: 1 })) {
            commits.push(commit);
          }
        } catch (error) {
          // Expected to fail due to missing HTTP mocks, but should not call git
        }

        // Verify execSync was not called
        expect(execSyncStub.called).to.be.false;

      } finally {
        // Restore environment
        if (originalEnv !== undefined) {
          process.env.RELEASE_PLEASE_USE_LOCAL_GIT = originalEnv;
        } else {
          delete process.env.RELEASE_PLEASE_USE_LOCAL_GIT;
        }

        if (originalTestEnv !== undefined) {
          process.env.ENVIRONMENT = originalTestEnv;
        } else {
          delete process.env.ENVIRONMENT;
        }
      }
    });
  });
});
