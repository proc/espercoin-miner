import { expect } from "chai";
import { network } from "hardhat";

const { ethers, networkHelpers } = await network.create();

const EASY = ethers.MaxUint256 >> 4n; // about 16 tries per solution, so tests mine in JavaScript
const REWARD = ethers.parseEther("50");

/** Brute-force a nonce for `miner` against the token's current challenge. */
async function solve(token: any, miner: string, valid = true): Promise<bigint> {
  const [challenge, target] = await Promise.all([token.challengeNumber(), token.miningTarget()]);
  for (let nonce = 0n; ; nonce++) {
    const digest = BigInt(ethers.solidityPackedKeccak256(["bytes32", "address", "uint256"], [challenge, miner, nonce]));
    if (digest < target === valid) return nonce;
  }
}

async function mine(token: any, miner: any) {
  return token.connect(miner).mint(await solve(token, miner.address));
}

describe("EsperCoin (mineable)", function () {
  async function deploy(target = EASY) {
    const [alice, bob, carol] = await ethers.getSigners();
    const token = await ethers.deployContract("EsperCoin", [target]);
    return { token, alice, bob, carol };
  }

  describe("launch state", function () {
    it("starts with zero supply: nobody holds ESPER until it is mined", async function () {
      const { token, alice } = await deploy();
      expect(await token.name()).to.equal("EsperCoin");
      expect(await token.symbol()).to.equal("ESPER");
      expect(await token.decimals()).to.equal(18n);
      expect(await token.totalSupply()).to.equal(0n);
      expect(await token.balanceOf(alice.address)).to.equal(0n);
      expect(await token.epochCount()).to.equal(0n);
    });

    it("rejects an initial target outside the allowed range", async function () {
      const factory = await ethers.getContractFactory("EsperCoin");
      await expect(factory.deploy(0n)).to.be.revertedWithCustomError(factory, "InvalidInitialTarget");
      await expect(factory.deploy(ethers.MaxUint256)).to.be.revertedWithCustomError(factory, "InvalidInitialTarget");
    });

    it("has no owner, admin mint, pause or upgrade functions", async function () {
      const { token } = await deploy();
      const functions = token.interface.fragments.filter((f) => f.type === "function").map((f: any) => f.name);
      for (const forbidden of ["owner", "transferOwnership", "pause", "grantRole", "upgradeTo", "mintTo", "setTarget"]) {
        expect(functions).to.not.include(forbidden);
      }
      // The only mint entry point takes a proof-of-work nonce and nothing else.
      expect(token.interface.getFunction("mint")!.inputs.map((i) => i.type)).to.deep.equal(["uint256"]);
    });
  });

  describe("mining", function () {
    it("pays the reward for a valid solution and moves to a new challenge", async function () {
      const { token, alice } = await deploy();
      const before = await token.challengeNumber();
      await expect(mine(token, alice)).to.emit(token, "Mint");
      expect(await token.balanceOf(alice.address)).to.equal(REWARD);
      expect(await token.totalSupply()).to.equal(REWARD);
      expect(await token.epochCount()).to.equal(1n);
      expect(await token.challengeNumber()).to.not.equal(before);
    });

    it("rejects a nonce that does not meet the target", async function () {
      const { token, alice } = await deploy();
      const bad = await solve(token, alice.address, false);
      await expect(token.connect(alice).mint(bad)).to.be.revertedWithCustomError(token, "InsufficientWork");
      expect(await token.totalSupply()).to.equal(0n);
    });

    it("does not let a solution be used twice", async function () {
      const { token, alice } = await deploy(1n << 240n); // hard enough that a stale nonce will not pass by luck
      const nonce = await solve(token, alice.address);
      await token.connect(alice).mint(nonce);
      await expect(token.connect(alice).mint(nonce)).to.be.revertedWithCustomError(token, "InsufficientWork");
      expect(await token.totalSupply()).to.equal(REWARD);
    });

    it("binds a solution to the miner who found it (no front-running)", async function () {
      const { token, alice, bob } = await deploy(1n << 240n); // ~65k tries: a stolen nonce will not work by luck
      const nonce = await solve(token, alice.address);
      await expect(token.connect(bob).mint(nonce)).to.be.revertedWithCustomError(token, "InsufficientWork");
      await token.connect(alice).mint(nonce);
      expect(await token.balanceOf(alice.address)).to.equal(REWARD);
      expect(await token.balanceOf(bob.address)).to.equal(0n);
    });

    it("lets several miners compete, each paid for their own work", async function () {
      const { token, alice, bob } = await deploy();
      await mine(token, alice);
      await mine(token, bob);
      await mine(token, alice);
      expect(await token.balanceOf(alice.address)).to.equal(REWARD * 2n);
      expect(await token.balanceOf(bob.address)).to.equal(REWARD);
      expect(await token.totalSupply()).to.equal(REWARD * 3n);
    });
  });

  describe("emission schedule", function () {
    it("halves the reward every 210,000 solutions", async function () {
      const { token } = await deploy();
      expect(await token.rewardAt(0)).to.equal(REWARD);
      expect(await token.rewardAt(209_999)).to.equal(REWARD);
      expect(await token.rewardAt(210_000)).to.equal(REWARD / 2n);
      expect(await token.rewardAt(420_000)).to.equal(REWARD / 4n);
      expect(await token.rewardAt(210_000 * 100)).to.equal(0n);
      expect(await token.getMiningReward()).to.equal(REWARD);
    });

    it("can never emit more than 21,000,000 ESPER in total", async function () {
      const { token } = await deploy();
      let total = 0n;
      for (let era = 0; era < 70; era++) total += (await token.rewardAt(era * 210_000)) * 210_000n;
      expect(await token.rewardAt(69 * 210_000)).to.equal(0n);
      expect(total <= (await token.MAX_SUPPLY())).to.equal(true);
      expect(total > ethers.parseEther("20999999")).to.equal(true);
    });
  });

  describe("difficulty", function () {
    const START = 1n << 250n;

    async function mineInterval(token: any, miner: any, secondsBetween: number) {
      for (let i = 0; i < 144; i++) {
        if ((await token.epochCount()) > 0n) await networkHelpers.time.increase(secondsBetween);
        await mine(token, miner);
      }
    }

    it("gets harder when solutions arrive faster than one per 10 minutes", async function () {
      const { token, alice } = await deploy(START);
      await mineInterval(token, alice, 300); // twice as fast as intended
      const target = await token.miningTarget();
      expect(target < START).to.equal(true);
      expect(target > START / 3n).to.equal(true); // roughly halved
      expect(await token.getMiningDifficulty()).to.equal((await token.MAX_TARGET()) / target);
    });

    it("gets easier when solutions arrive too slowly", async function () {
      const { token, alice } = await deploy(START);
      await mineInterval(token, alice, 1200); // half the intended speed
      const target = await token.miningTarget();
      expect(target > START).to.equal(true);
      expect(target < START * 3n).to.equal(true);
    });

    it("never moves more than 4x in one adjustment, and never past the easiest target", async function () {
      const { token, alice } = await deploy(START);
      await mineInterval(token, alice, 1); // absurdly fast
      expect(await token.miningTarget()).to.equal((START / 86_400n) * 21_600n); // exactly 4x harder

      const easy = await ethers.deployContract("EsperCoin", [EASY]);
      await mineInterval(easy, alice, 100_000); // absurdly slow
      expect(await easy.miningTarget()).to.equal(await easy.MAX_TARGET());
    });
  });

  describe("ERC-20 behaviour", function () {
    async function funded() {
      const ctx = await deploy();
      await mine(ctx.token, ctx.alice);
      return ctx;
    }

    it("transfers mined tokens", async function () {
      const { token, alice, bob } = await funded();
      await expect(token.connect(alice).transfer(bob.address, 100n)).to.emit(token, "Transfer").withArgs(alice.address, bob.address, 100n);
      expect(await token.balanceOf(bob.address)).to.equal(100n);
      await expect(token.connect(bob).transfer(alice.address, 101n)).to.be.revertedWithCustomError(token, "ERC20InsufficientBalance");
    });

    it("supports allowances and enforces their limit", async function () {
      const { token, alice, bob, carol } = await funded();
      await token.connect(alice).approve(bob.address, 500n);
      await token.connect(bob).transferFrom(alice.address, carol.address, 300n);
      expect(await token.allowance(alice.address, bob.address)).to.equal(200n);
      await expect(token.connect(bob).transferFrom(alice.address, carol.address, 201n)).to.be.revertedWithCustomError(token, "ERC20InsufficientAllowance");
    });

    it("lets holders burn their own tokens", async function () {
      const { token, alice, bob } = await funded();
      await token.connect(alice).burn(400n);
      expect(await token.totalSupply()).to.equal(REWARD - 400n);
      await expect(token.connect(bob).burnFrom(alice.address, 1n)).to.be.revertedWithCustomError(token, "ERC20InsufficientAllowance");
    });

    it("supports gasless approvals (EIP-2612 permit) without replay", async function () {
      const { token, alice, bob, carol } = await funded();
      const { chainId } = await ethers.provider.getNetwork();
      const domain = { name: "EsperCoin", version: "1", chainId, verifyingContract: await token.getAddress() };
      const types = {
        Permit: [
          { name: "owner", type: "address" },
          { name: "spender", type: "address" },
          { name: "value", type: "uint256" },
          { name: "nonce", type: "uint256" },
          { name: "deadline", type: "uint256" },
        ],
      };
      const message = { owner: alice.address, spender: bob.address, value: 777n, nonce: await token.nonces(alice.address), deadline: ethers.MaxUint256 };
      const { v, r, s } = ethers.Signature.from(await alice.signTypedData(domain, types, message));
      await token.connect(carol).permit(alice.address, bob.address, 777n, ethers.MaxUint256, v, r, s);
      expect(await token.allowance(alice.address, bob.address)).to.equal(777n);
      await expect(token.connect(carol).permit(alice.address, bob.address, 777n, ethers.MaxUint256, v, r, s)).to.be.revertedWithCustomError(token, "ERC2612InvalidSigner");
    });
  });
});
