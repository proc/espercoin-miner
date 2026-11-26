// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Burnable} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Burnable.sol";
import {ERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";

/// @title EsperCoin (ESPER)
/// @notice A mineable ERC-20. No tokens exist at deployment; the only way to create ESPER is
///         to find a proof-of-work solution and submit it to `mint`.
/// @dev Emission follows Bitcoin's shape: 50 ESPER per solution, halving every 210,000
///      solutions, for a hard cap just under 21,000,000 ESPER. Difficulty retargets every
///      144 solutions towards one solution per 10 minutes.
///      There is no owner, no premine, no pause and no upgrade path: after deployment
///      nobody, including the deployer, has any special power over the token.
///      The mining interface follows EIP-918 (the 0xBitcoin scheme).
contract EsperCoin is ERC20, ERC20Burnable, ERC20Permit {
    uint256 public constant MAX_SUPPLY = 21_000_000 * 10 ** 18;
    uint256 public constant INITIAL_REWARD = 50 * 10 ** 18;
    uint256 public constant HALVING_INTERVAL = 210_000; // solutions per reward era
    uint256 public constant TARGET_MINT_INTERVAL = 10 minutes;
    uint256 public constant ADJUSTMENT_INTERVAL = 144; // solutions between retargets (~1 day)
    uint256 public constant MAX_TARGET = type(uint256).max >> 4; // easiest difficulty allowed
    uint256 public constant MIN_TARGET = 1 << 16; // hardest difficulty allowed

    /// @notice Value every solution must be built on. Changes after each successful mint.
    bytes32 public challengeNumber;
    /// @notice A solution's hash, read as a number, must be below this. Lower is harder.
    uint256 public miningTarget;
    /// @notice Number of solutions accepted so far.
    uint256 public epochCount;
    /// @notice Timestamp at which the current difficulty period started.
    uint256 public lastAdjustmentTime;

    event Mint(address indexed miner, uint256 reward, uint256 epochCount, bytes32 newChallengeNumber);
    event DifficultyAdjusted(uint256 newTarget);

    error InvalidInitialTarget();
    error InsufficientWork(bytes32 digest, uint256 target);
    error MiningFinished();

    constructor(uint256 initialTarget) ERC20("EsperCoin", "ESPER") ERC20Permit("EsperCoin") {
        if (initialTarget < MIN_TARGET || initialTarget > MAX_TARGET) revert InvalidInitialTarget();
        miningTarget = initialTarget;
        challengeNumber = keccak256(abi.encode(block.chainid, address(this), blockhash(block.number - 1)));
    }

    /// @notice Claim the current reward with a proof-of-work solution.
    /// @dev The hash covers msg.sender, so a solution is only valid for the miner who
    ///      found it and cannot be stolen from the mempool by someone else.
    /// @param nonce Any number such that keccak256(challengeNumber, msg.sender, nonce) < miningTarget.
    function mint(uint256 nonce) external returns (bool) {
        uint256 reward = rewardAt(epochCount);
        if (reward == 0) revert MiningFinished();

        bytes32 digest = keccak256(abi.encodePacked(challengeNumber, msg.sender, nonce));
        if (uint256(digest) >= miningTarget) revert InsufficientWork(digest, miningTarget);

        uint256 epoch = ++epochCount;
        if (epoch == 1) {
            lastAdjustmentTime = block.timestamp; // the clock starts with the first miner, not at deployment
        } else if (epoch % ADJUSTMENT_INTERVAL == 0) {
            _adjustDifficulty();
        }

        // The next challenge depends on this solution and a recent block hash, so nobody
        // can start working on it before this mint lands.
        bytes32 next = keccak256(abi.encode(digest, blockhash(block.number - 1), epoch));
        challengeNumber = next;

        _mint(msg.sender, reward);
        emit Mint(msg.sender, reward, epoch, next);
        return true;
    }

    /// @notice Reward paid for the solution that follows `solutionsSoFar` accepted solutions.
    function rewardAt(uint256 solutionsSoFar) public pure returns (uint256) {
        uint256 era = solutionsSoFar / HALVING_INTERVAL;
        return era >= 64 ? 0 : INITIAL_REWARD >> era;
    }

    /// @dev Scale the target by how long the last period took, limited to 4x either way.
    function _adjustDifficulty() private {
        uint256 expected = ADJUSTMENT_INTERVAL * TARGET_MINT_INTERVAL;
        uint256 elapsed = block.timestamp - lastAdjustmentTime;
        if (elapsed < expected / 4) elapsed = expected / 4;
        if (elapsed > expected * 4) elapsed = expected * 4;

        uint256 target = (miningTarget / expected) * elapsed; // divide first: cannot overflow
        if (target < MIN_TARGET) target = MIN_TARGET;
        if (target > MAX_TARGET) target = MAX_TARGET;

        miningTarget = target;
        lastAdjustmentTime = block.timestamp;
        emit DifficultyAdjusted(target);
    }

    // ---- EIP-918 read interface ----

    function getChallengeNumber() external view returns (bytes32) {
        return challengeNumber;
    }

    function getMiningTarget() external view returns (uint256) {
        return miningTarget;
    }

    function getMiningDifficulty() external view returns (uint256) {
        return MAX_TARGET / miningTarget;
    }

    function getMiningReward() external view returns (uint256) {
        return rewardAt(epochCount);
    }
}
