// backend/test/DecentralizedJobBoard.test.js
const { expect } = require('chai');
const { BN, expectEvent, expectRevert, time } = require('@openzeppelin/test-helpers');
const JobBoard = artifacts.require('JobBoard');

contract('JobBoard', (accounts) => {
  const [deployer, employer, freelancer, otherAccount] = accounts;
  const REFUND_DELAY_SECONDS = 7 * 24 * 3600; // Match contract constant
  const budget = new BN(web3.utils.toWei('1', 'ether'));
  const zeroAddress = '0x0000000000000000000000000000000000000000';

  // Placeholder CID for testing - replace actual descriptions with this
  const sampleCID = 'QmXgZAUWd8yo4ubGDQaGfAwKLwqZWdWJqGZvKL44MCW4xX'; // Example IPFS CID
  const sampleCID2 = 'QmYgZAUWd8yo4ubGDQaGfAwKLwqZWdWJqGZvKL55MCW5yY'; // Another example

  // Match the enum exactly from JobBoard.sol
  const JobStatus = {
      OPEN: new BN(0),
      ASSIGNED: new BN(1),
      AWAITING_APPROVAL: new BN(2),
      COMPLETED: new BN(3),
      REFUNDED: new BN(4),
      DISPUTED: new BN(5)
  };

  let contract;

  beforeEach(async () => {
    contract = await JobBoard.new({ from: deployer }); // Deploy fresh contract for each test
  });

  describe('Job Posting', () => {
    it('should allow employers to post jobs with valid details', async () => {
      const title = 'Web3 Developer';
      // Use placeholder CID instead of description string
      const descriptionCID = sampleCID;
      const result = await contract.postJob(title, descriptionCID, budget, { from: employer });

      // --- CORRECTED: Check for descriptionCID in the event ---
      expectEvent(result, 'JobPosted', {
        jobId: new BN(1),
        employer: employer,
        title: title,
        budget: budget,
        descriptionCID: descriptionCID // Check the CID in the event
      });

      const jobCount = await contract.getJobCount();
      expect(jobCount).to.be.bignumber.equal(new BN(1));

      // --- CORRECTED: Check for descriptionCID in the struct ---
      // Fetch using the public getter for the mapping if getJob isn't needed here,
      // or use getJob if preferred and available (contract.jobs might be simpler here)
      const job = await contract.jobs(1); // Accessing the public mapping
      expect(job.id).to.be.bignumber.equal(new BN(1));
      expect(job.title).to.equal(title);
      expect(job.descriptionCID).to.equal(descriptionCID); // Check descriptionCID field
      expect(job.budget).to.be.bignumber.equal(budget);
      expect(job.employer).to.equal(employer);
      expect(job.freelancer).to.equal(zeroAddress);
      expect(job.status).to.be.bignumber.equal(JobStatus.OPEN);
      expect(job.escrowTime).to.be.bignumber.equal(new BN(0));
    });

    it('should reject jobs with zero budget', async () => {
      // --- CORRECTED: Pass CID ---
      await expectRevert(
        contract.postJob('Zero Budget Job', sampleCID, 0, { from: employer }),
        'JobBoard: Budget must be greater than 0'
      );
    });

    it('should reject jobs with empty title', async () => {
       // --- CORRECTED: Pass CID ---
        await expectRevert(
          contract.postJob('', sampleCID, budget, { from: employer }),
          'JobBoard: Title cannot be empty'
        );
      });

     // <<< ADDED: Test for empty CID >>>
     it('should reject jobs with empty description CID', async () => {
        await expectRevert(
          contract.postJob('Valid Title', '', budget, { from: employer }),
          'JobBoard: Description CID cannot be empty'
        );
      });
  });

  describe('Escrowing Funds', () => {
      beforeEach(async () => {
          // --- CORRECTED: Pass CID ---
          await contract.postJob('Escrow Test Job', sampleCID, budget, { from: employer });
      });

      it('should allow the employer to escrow the correct amount', async () => {
        const result = await contract.escrowFunds(1, { from: employer, value: budget });
        expectEvent(result, 'PaymentEscrowed', { /* ... unchanged ... */ });
        const escrowed = await contract.getEscrowAmount(1);
        expect(escrowed).to.be.bignumber.equal(budget);
        const job = await contract.jobs(1);
        expect(job.escrowTime).to.be.bignumber.gt(new BN(0));
      });

      it('should reject escrow if amount does not match budget', async () => { /* ... unchanged ... */ });
      it('should reject escrow from non-employer', async () => { /* ... unchanged ... */ });
      it('should reject escrow if funds are already escrowed', async () => { /* ... unchanged ... */ });
      it('should reject escrow if job is not OPEN', async () => { /* ... unchanged ... */ });
      it('should reject escrow if job does not exist', async () => { /* ... unchanged ... */ });
  });

  describe('Applying for Jobs', () => {
    beforeEach(async () => {
        // --- CORRECTED: Pass CID ---
      await contract.postJob('Apply Test Job', sampleCID, budget, { from: employer });
      await contract.escrowFunds(1, { from: employer, value: budget });
    });

    it('should allow a freelancer to apply for an open, escrowed job', async () => {
        const result = await contract.applyForJob(1, { from: freelancer });
        expectEvent(result, 'JobApplied', { /* ... unchanged ... */ });
        const job = await contract.jobs(1);
        expect(job.freelancer).to.equal(freelancer);
        expect(job.status).to.be.bignumber.equal(JobStatus.ASSIGNED);
    });

    it('should reject application if funds are not escrowed', async () => {
        // --- CORRECTED: Pass CID ---
      await contract.postJob('Apply No Escrow Job', sampleCID2, budget, { from: employer }); // Job ID 2
      await expectRevert(
        contract.applyForJob(2, { from: freelancer }),
        'JobBoard: Funds not escrowed by employer'
      );
    });

    it('should reject application if job is not open (e.g., already assigned)', async () => { /* ... unchanged ... */ });
    it('should reject application if job is not open (e.g., completed/refunded)', async () => { /* ... unchanged ... */ });
    it('should reject application from the employer', async () => { /* ... unchanged ... */ });
    it('should reject application if job does not exist', async () => { /* ... unchanged ... */ });
  });

  // --- Test for markWorkDone ---
  describe('Marking Work Done', () => {
      beforeEach(async () => {
          // --- CORRECTED: Pass CID ---
          await contract.postJob('Mark Done Test', sampleCID, budget, { from: employer });
          await contract.escrowFunds(1, { from: employer, value: budget });
          await contract.applyForJob(1, { from: freelancer }); // Status -> ASSIGNED
      });

      it('should allow the assigned freelancer to mark work as done', async () => {
        const result = await contract.markWorkDone(1, { from: freelancer });
        expectEvent(result, 'WorkSubmitted', { /* ... unchanged ... */ });
        const job = await contract.jobs(1);
        expect(job.status).to.be.bignumber.equal(JobStatus.AWAITING_APPROVAL);
      });

      it('should reject marking done if not the assigned freelancer', async () => { /* ... unchanged ... */ });
      it('should reject marking done if job is not ASSIGNED', async () => { /* ... unchanged ... */ });
      it('should reject marking done if job does not exist', async () => { /* ... unchanged ... */ });
  });

  describe('Releasing Payment', () => {
    beforeEach(async () => {
        // --- CORRECTED: Pass CID ---
      await contract.postJob('Payment Test Job', sampleCID, budget, { from: employer });
      await contract.escrowFunds(1, { from: employer, value: budget });
      await contract.applyForJob(1, { from: freelancer });
      await contract.markWorkDone(1, { from: freelancer }); // Status -> AWAITING_APPROVAL
    });

    it('should allow the employer to release payment to the assigned freelancer', async () => { /* ... unchanged ... */ });
    it('should reject payment release from non-employer', async () => { /* ... unchanged ... */ });
    it('should reject payment release if job is not AWAITING_APPROVAL', async () => {
        // --- CORRECTED: Pass CID ---
        await contract.postJob('Not Awaiting Job', sampleCID2, budget, { from: employer }); // Job ID 2
        await contract.escrowFunds(2, { from: employer, value: budget });
        await contract.applyForJob(2, { from: freelancer }); // Status -> ASSIGNED
        await expectRevert( contract.releasePayment(2, { from: employer }), 'JobBoard: Work must be submitted (AWAITING_APPROVAL)' );
        // --- CORRECTED: Pass CID ---
        await contract.postJob('Still Open Job', sampleCID, budget, { from: employer }); // Job ID 3
        await contract.escrowFunds(3, { from: employer, value: budget }); // Status -> OPEN
        await expectRevert( contract.releasePayment(3, { from: employer }), 'JobBoard: Work must be submitted (AWAITING_APPROVAL)' );
    });
    it('should reject payment release if job does not exist', async () => { /* ... unchanged ... */ });
  });

  describe('Refunding Employer', () => {
    beforeEach(async () => {
        // --- CORRECTED: Pass CID ---
      await contract.postJob('Refund Test Job', sampleCID, budget, { from: employer });
      await contract.escrowFunds(1, { from: employer, value: budget }); // Status OPEN, escrow done
    });

    it('should allow the employer to refund after the delay if job is still open', async () => { /* ... unchanged ... */ });
    it('should reject refund before the delay has passed', async () => { /* ... unchanged ... */ });
    it('should reject refund if job is not OPEN (e.g., assigned)', async () => { /* ... unchanged ... */ });
    it('should reject refund if funds were never escrowed', async () => {
        // --- CORRECTED: Pass CID ---
        await contract.postJob('No Escrow Refund Job', sampleCID2, budget, { from: employer }); // Job ID 2
        await time.increase(REFUND_DELAY_SECONDS + 1);
        await expectRevert( contract.refundEmployer(2, { from: employer }), 'JobBoard: No funds escrowed' );
    });
    it('should reject refund from non-employer', async () => { /* ... unchanged ... */ });
    it('should reject refund if job does not exist', async () => { /* ... unchanged ... */ });
  });

  describe('View Functions', () => {
      it('getJobCount should return the correct count', async () => {
          // --- CORRECTED: Pass CID ---
          let count = await contract.getJobCount();
          expect(count).to.be.bignumber.equal(new BN(0));
          await contract.postJob('Job 1', sampleCID, budget, { from: employer });
          count = await contract.getJobCount();
          expect(count).to.be.bignumber.equal(new BN(1));
          await contract.postJob('Job 2', sampleCID2, budget, { from: employer });
          count = await contract.getJobCount();
          expect(count).to.be.bignumber.equal(new BN(2));
      });

      it('getJob should return correct job details', async () => {
          const title = 'View Job';
          // --- Use placeholder CID ---
          const descriptionCID = sampleCID;
          await contract.postJob(title, descriptionCID, budget, { from: employer });
          await contract.escrowFunds(1, { from: employer, value: budget });
          await contract.applyForJob(1, { from: freelancer });

          // --- Use getJob function ---
          const job = await contract.getJob(1);

          expect(job.id).to.be.bignumber.equal(new BN(1));
          expect(job.title).to.equal(title);
          // --- CORRECTED: Check descriptionCID ---
          expect(job.descriptionCID).to.equal(descriptionCID); // Check the CID field
          expect(job.budget).to.be.bignumber.equal(budget);
          expect(job.employer).to.equal(employer);
          expect(job.freelancer).to.equal(freelancer);
          expect(job.status).to.be.bignumber.equal(JobStatus.ASSIGNED);
          expect(job.escrowTime).to.be.bignumber.gt(new BN(0));
      });

      it('getEscrowAmount should return the correct escrowed amount', async () => {
          // --- CORRECTED: Pass CID ---
          await contract.postJob('Escrow View', sampleCID, budget, { from: employer }); // Job ID 1
          // ... rest of test unchanged ...
          let amount = await contract.getEscrowAmount(1);
          expect(amount).to.be.bignumber.equal(new BN(0));
          await contract.escrowFunds(1, { from: employer, value: budget });
          amount = await contract.getEscrowAmount(1);
          expect(amount).to.be.bignumber.equal(budget);
          await contract.applyForJob(1, { from: freelancer });
          await contract.markWorkDone(1, { from: freelancer });
          await contract.releasePayment(1, { from: employer });
          amount = await contract.getEscrowAmount(1);
          expect(amount).to.be.bignumber.equal(new BN(0));
      });

      it('getJob should revert for non-existent job', async () => { /* ... unchanged ... */ });
      it('getEscrowAmount should revert for non-existent job', async () => { /* ... unchanged ... */ });
  });

  // TODO: Add tests for dispute resolution (raiseDispute, resolveDispute) if needed
});