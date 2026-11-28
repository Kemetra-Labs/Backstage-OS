import { Module, type DynamicModule } from '@nestjs/common';
import { WORKSPACE_RESOLVER, WorkspaceGuard } from '../auth/workspace.guard';
import type { WorkspaceResolver } from '../auth/workspace-resolver';
import { GovernanceController, GOVERNANCE_REPOSITORY } from './governance.controller';
import type { GovernanceRepository } from './governance.repository';

/** Registered only with the database (BACK-183). The global AuthGuard (AuthModule) protects every route here. */
@Module({})
export class GovernanceModule {
  static register(repo: GovernanceRepository, workspaces: WorkspaceResolver): DynamicModule {
    return {
      module: GovernanceModule,
      controllers: [GovernanceController],
      providers: [{ provide: GOVERNANCE_REPOSITORY, useValue: repo }, { provide: WORKSPACE_RESOLVER, useValue: workspaces }, WorkspaceGuard],
    };
  }
}
