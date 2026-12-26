import { RestSettings } from './apps/Design.js';
import React, { useState } from 'react';
import { BrowserSettings } from './Browser.js';
import { ExcelSettings } from './ExcelSettings.js';
import { PluginSettings } from './Plugins.js';
import { ChartsSettings } from './Charts.js';
import { ReportsSettings } from './Reports.js';
export function PluginCatalog({ sqlShortcut = 0 }: { sqlShortcut?: number }) {
  const [selected, setSelected] = useState('reports');
  React.useEffect(() => {
    if (sqlShortcut) setSelected('mssql');
  }, [sqlShortcut]);
  const plugins = [
    { id: 'rest', label: 'REST APIs', description: 'App data connections', view: <RestSettings /> },
    {
      id: 'reports',
      label: 'Reports',
      description: 'Branded PDF reports',
      view: <ReportsSettings />,
    },
    { id: 'charts', label: 'Charts', description: 'Visualize your data', view: <ChartsSettings /> },
    {
      id: 'mssql',
      label: 'MSSQL',
      description: 'SQL Server connections',
      view: <PluginSettings />,
    },
    {
      id: 'excel',
      label: 'Frame for Excel',
      description: 'Workbook add-in',
      view: <ExcelSettings />,
    },
    {
      id: 'browser',
      label: 'Frame for Browser',
      description: 'Chrome extension',
      view: <BrowserSettings admin />,
    },
  ];
  return (
    <div className="plugin-catalog">
      <nav aria-label="Plugin settings">
        {plugins.map((p) => (
          <button
            key={p.id}
            type="button"
            aria-label={`${p.label} plugin`}
            aria-pressed={selected === p.id}
            onClick={() => setSelected(p.id)}
          >
            <strong>{p.label}</strong>
            <span>{p.description}</span>
          </button>
        ))}
      </nav>
      <div className="plugin-detail">
        {plugins.map((p) => (
          <div key={p.id} hidden={selected !== p.id}>
            {p.view}
          </div>
        ))}
      </div>
    </div>
  );
}
