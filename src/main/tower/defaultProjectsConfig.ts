import os from 'node:os';
import type { TowerProjectsConfig } from './floorMatcher';

/**
 * Creates a clean, public-repo-safe default TelTech Tower projects config with
 * all 5 floors and empty workspacePaths (users configure local project folders
 * at runtime in Electron userData/tower/tower.projects.json).
 */
export function createDefaultProjectsConfig(machineName?: string): TowerProjectsConfig {
  const resolvedName =
    (typeof machineName === 'string' && machineName.trim()) ||
    os.hostname() ||
    'TELTECH-LOCAL-PC';

  return {
    version: 1,
    machineName: resolvedName,
    floors: [
      {
        floorIndex: 5,
        code: '05',
        name: 'Cobertura · Sala dos Sócios',
        shortName: 'Sócios',
        workspacePaths: [],
        projectId: '',
        keywords: ['teltech', 'tower', 'naveasy', 'harness', 'socio', 'diretoria'],
        defaultRole: 'Agente Estratégia & TelTech',
      },
      {
        floorIndex: 4,
        code: '04',
        name: 'PRATIC PET',
        shortName: 'PRATIC PET',
        workspacePaths: [],
        projectId: '',
        keywords: ['pratic', 'pet', 'banho', 'tosa', 'vet', 'clinica', 'petshop'],
        defaultRole: 'Agente PRATIC PET',
      },
      {
        floorIndex: 3,
        code: '03',
        name: 'PDV ADEGA',
        shortName: 'PDV ADEGA',
        workspacePaths: [],
        projectId: '',
        keywords: ['adega', 'bebida', 'cerveja', 'vinho', 'combo', 'drink'],
        defaultRole: 'Agente PDV ADEGA',
      },
      {
        floorIndex: 2,
        code: '02',
        name: 'PDV LOJISTA',
        shortName: 'PDV LOJISTA',
        workspacePaths: [],
        projectId: '',
        keywords: ['lojista', 'loja', 'varejo', 'nfce', 'nfe', 'grade', 'pdv'],
        defaultRole: 'Agente PDV LOJISTA',
      },
      {
        floorIndex: 1,
        code: '01',
        name: 'SHARK SYSTEM',
        shortName: 'SHARK SYSTEM',
        workspacePaths: [],
        projectId: '',
        keywords: ['shark', 'system', 'erp', 'core', 'api', 'automacao', 'webhook'],
        defaultRole: 'Agente SHARK SYSTEM',
      },
    ],
  };
}
