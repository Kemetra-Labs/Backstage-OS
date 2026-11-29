import { Module } from "@nestjs/common";
import { ProcessController } from "./health/process.controller";

@Module({ controllers: [ProcessController] })
export class AppModule {}

// Depot verification marker (rollout step 6): comment only, PR will be closed unmerged.
