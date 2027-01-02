// Settings → Project: this project's settings (kept in its phantasma.json → settings).
import React from 'react';
import { Fields } from './Fields';
import { MainAudio } from './MainAudio';
import { CleanNow, StoragePage } from '../SettingsStorage';
import { FoldersBox } from '../MediaPanel';
import { VersionControlPage } from '../SettingsVc';

/** a note on every project page: where these live */
const Own: React.FC = () => <p className="dim small">For this project only: saved in its phantasma.json.</p>;

export const ProjectAudioPage: React.FC = () => (
  <>
    <MainAudio />
    <Own />
    <Fields page="project-audio" />
  </>
);

export const ProjectLyricsPage: React.FC = () => (<><Own /><Fields page="project-lyrics" /></>);

export const ProjectGenerationPage: React.FC = () => (<><Own /><Fields page="project-generation" /></>);

export const ProjectStoragePage: React.FC = () => (
  <>
    <StoragePage />
    <Own />
    <Fields page="project-storage" />
    <CleanNow />
    <h4>Media folders</h4>
    <p className="dim small">Where footage is picked from. Changing them scans the media again.</p>
    <FoldersBox />
  </>
);

export const ProjectVcPage: React.FC = () => (
  <>
    <VersionControlPage />
    <Own />
    <Fields page="project-vc" />
  </>
);
