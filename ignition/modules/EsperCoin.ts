import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

export default buildModule("EsperCoinModule", (m) => {
  // Starting difficulty: a solution's hash must be below this number. 2^224 means about
  // 4 billion hashes per solution (seconds on one GPU). The contract retargets itself
  // every 144 solutions, so this only shapes the first days. To override:
  //   --parameters ignition/parameters.json   ({"EsperCoinModule": {"initialTarget": "<number>n"}})
  const initialTarget = m.getParameter("initialTarget", 2n ** 224n);
  const esperCoin = m.contract("EsperCoin", [initialTarget]);
  return { esperCoin };
});
