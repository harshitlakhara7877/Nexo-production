import dns from "node:dns";
import mongoose from "mongoose";


const connectDB = async () => {
  try{
    // Optional, for networks whose DNS doesn't answer the SRV lookup that
    // mongodb+srv:// needs. Affects this Node process only, not the system.
    const dnsServers = (process.env.MONGO_DNS_SERVERS || "")
      .split(",")
      .map((server) => server.trim())
      .filter(Boolean);

    if (dnsServers.length) dns.setServers(dnsServers);

    await mongoose.connect(process.env.MONGO_URI);

    console.log("mongodb connected")
  }catch(error){
    console.error("mongodb connection failed:", error.message);

    // The message above is generic, so also show what each server answered.
    for (const [host, server] of error.reason?.servers ?? []) {
      console.error(`  ${host}: ${server.error?.message ?? "no answer"}`);
    }

    process.exit(1);
  }
}

export default connectDB;
