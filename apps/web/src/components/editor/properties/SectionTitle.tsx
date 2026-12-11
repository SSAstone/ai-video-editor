import React from 'react';

export function SectionTitle({ icon, color, children }: { icon: React.ReactNode; color: string; children: React.ReactNode }) {
  return (
    <div className={`text-xs font-semibold flex items-center space-x-1.5 ${color}`}>
      {icon}
      <span>{children}</span>
    </div>
  );
}
