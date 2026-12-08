import { useState } from 'react';
import { supabase } from '../../utils/supabaseClient';
import { updateSyncedData } from '../../utils/supabaseSync';
import { sanitizeHTML } from '../../utils/security';
import { ADMIN_MODULES, MODULE_GROUPS, ROLE_OPTIONS, roleKey, roleCanUse, defaultModulesForRole, cleanModuleList } from '../../utils/adminModules';


const isValidEmail = (email) => {
  const re = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return re.test(String(email).toLowerCase().trim());
};

const normalizeText = (value) => (typeof value === 'string' ? value.trim().toLowerCase() : '');

const isAdminUser = (user) => {
  if (!user) return false;
  const email = normalizeText(user.email);
  const role = normalizeText(user.role);
  return email === 'admin@donhelado.com' || role.includes('admin');
};

// Defaults per role, role limits and module names live in utils/adminModules.
const getDefaultAllowedTabsForRole = (role) => defaultModulesForRole(role);

const withTimeout = (promise, ms, label) => {
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} tardó demasiado.`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

export default function UserManager({
  currentUser,
  setCurrentUser,
  staffUsers,
  onUpdateStaffUsers,
  staffPermissions = {},
  onUpdateStaffPermissions,
  addLog,
  showAlert
}) {
  const alert = (msg) => {
    if (showAlert) {
      const isError = msg.toLowerCase().includes('error') || msg.toLowerCase().includes('falló') || msg.toLowerCase().includes('no se puede') || msg.toLowerCase().includes('inválido') || msg.toLowerCase().includes('vacío') || msg.toLowerCase().includes('obligatorio') || msg.toLowerCase().includes('ya existe');
      const isSuccess = msg.toLowerCase().includes('éxito') || msg.toLowerCase().includes('guardados') || msg.toLowerCase().includes('actualizados') || msg.toLowerCase().includes('sincronizados');
      const type = isError ? 'warning' : isSuccess ? 'success' : 'info';
      const title = isError ? 'Atención' : isSuccess ? 'Operación Exitosa' : 'Aviso';
      showAlert(title, msg, type);
    } else {
      window.alert(msg);
    }
  };

  // --- Estados Locales ---
  const [showAddUser, setShowAddUser] = useState(false);
  const [newUser, setNewUser] = useState(() => ({ name: '', email: '', role: 'Operador', password: '', phone: '', allowedTabs: defaultModulesForRole('Operador') }));
  const [editingUserPassword, setEditingUserPassword] = useState(null);
  const [newPasswordForUser, setNewPasswordForUser] = useState('');
  const [editingUser, setEditingUser] = useState(null);
  const [isSavingStaff, setIsSavingStaff] = useState(false);

  const syncAdminMutation = async (payload, label) => {
    if (!supabase?.auth) return { ok: false, offline: true };
    try {
      const password = String(payload.p_password || '').trim();
      if (payload.p_action !== 'delete' && password && password.length < 6) {
        throw new Error('La contraseña debe tener al menos 6 caracteres para Supabase Auth.');
      }

      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      const accessToken = sessionData?.session?.access_token;
      if (!accessToken) return { ok: false, offline: true };

      const response = await fetch('/api/admin-auth-user', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          adminAccessToken: accessToken,
          action: payload.p_action || 'upsert',
          email: payload.p_target_email,
          password: payload.p_password || '',
          name: payload.p_name || '',
          role: payload.p_role || '',
          status: payload.p_status || '',
          ...(payload.p_phone !== undefined ? { phone: payload.p_phone } : {}),
          ...(Array.isArray(payload.p_allowed_tabs) ? { allowedTabs: payload.p_allowed_tabs } : {}),
        }),
      });

      const result = await response.json().catch(() => ({}));
      if (!response.ok || result?.ok === false) {
        console.warn('Respuesta admin-auth-user:', result);
        throw new Error(`${result?.step ? `${result.step}: ` : ''}${result?.error || 'No se pudo sincronizar el personal en el servidor.'}`);
      }
      if (result.warning) {
        alert(`Aviso: ${result.warning}`);
      }
      return { ok: true, staffUsers: result.staffUsers, staffPermissions: result.staffPermissions };
    } catch (err) {
      console.warn(`No se pudo sincronizar ${label} en el servidor:`, err.message);
      return { ok: false, error: err.message };
    }
  };

  const persistStaffSnapshot = async (nextStaffUsers, nextPermissions = staffPermissions) => {
    const [staffResult, permissionsResult] = await Promise.allSettled([
      withTimeout(updateSyncedData('staff_users', nextStaffUsers, { immediate: true }), 10000, 'El guardado de personal'),
      withTimeout(updateSyncedData('staff_permissions', nextPermissions, { immediate: true }), 10000, 'El guardado de permisos')
    ]);

    if (staffResult.status === 'rejected') {
      console.warn('No se pudo guardar staff_users en Supabase:', staffResult.reason?.message || staffResult.reason);
    }
    if (permissionsResult.status === 'rejected') {
      console.warn('No se pudo guardar staff_permissions en Supabase:', permissionsResult.reason?.message || permissionsResult.reason);
    }

    return staffResult.status === 'fulfilled' && staffResult.value !== false;
  };

  const handleCopyStaffSummary = async () => {
    const report = staffUsers.map(user => {
      const saved = staffPermissions[user.email];
      const tabs = (Array.isArray(saved) ? cleanModuleList(saved, roleKey(user.role)) : defaultModulesForRole(user.role))
        .map(id => ADMIN_MODULES.find(m => m.id === id)?.label || id);
      return [
        `${user.name} <${user.email}>`,
        `Rol: ${user.role}`,
        `Estado: ${user.status || 'Activo'}`,
        `Módulos: ${tabs.length > 0 ? tabs.join(', ') : 'ninguno'}`
      ].join(' | ');
    }).join('\n');

    const text = `RESUMEN DE PERSONAL\n${report || 'Sin colaboradores registrados.'}`;
    try {
      await navigator.clipboard.writeText(text);
      alert('Resumen de personal copiado al portapapeles.');
    } catch {
      alert('No se pudo copiar el resumen, pero puedes usar el listado visible.');
    }
  };

  const applySyncedStaff = (serverRes, fallbackUsers, fallbackPermissions) => {
    const finalUsers = Array.isArray(serverRes?.staffUsers) ? serverRes.staffUsers : fallbackUsers;
    const finalPerms = serverRes?.staffPermissions && typeof serverRes.staffPermissions === 'object'
      ? serverRes.staffPermissions
      : fallbackPermissions;
    onUpdateStaffUsers(finalUsers);
    if (finalPerms && onUpdateStaffPermissions) onUpdateStaffPermissions(finalPerms);
  };

  // --- CRUD Handlers ---
  const handleAddUserSubmit = async (e) => {
    e.preventDefault();
    if (isSavingStaff) return;
    const sanitizedName = sanitizeHTML(newUser.name);
    const sanitizedEmail = sanitizeHTML(newUser.email).toLowerCase().trim();
    const sanitizedPassword = sanitizeHTML(newUser.password);

    if (!sanitizedName || !sanitizedEmail) {
      alert("El nombre y el correo electrónico son obligatorios.");
      return;
    }
    if (sanitizedPassword && sanitizedPassword.length < 6) {
      alert("La contraseña debe tener al menos 6 caracteres para iniciar sesión.");
      return;
    }
    if (!isValidEmail(sanitizedEmail)) {
      alert("Por favor ingresa un correo electrónico válido.");
      return;
    }

    if (staffUsers.some(u => u.email.toLowerCase() === sanitizedEmail)) {
      alert("Este correo electrónico ya está registrado.");
      return;
    }

    const sanitizedPhone = sanitizeHTML(newUser.phone || '').trim();
    const selectedTabs = Array.isArray(newUser.allowedTabs)
      ? cleanModuleList(newUser.allowedTabs, roleKey(newUser.role))
      : getDefaultAllowedTabsForRole(newUser.role);
    const added = { 
      name: sanitizedName, 
      email: sanitizedEmail, 
      role: newUser.role, 
      phone: sanitizedPhone,
      status: 'Activo',
      allowedTabs: selectedTabs,
    };

    const nextStaffUsers = [...staffUsers, added];
    const nextPermissions = { ...staffPermissions, [sanitizedEmail]: selectedTabs };

    setIsSavingStaff(true);
    try {
      const authRes = await syncAdminMutation({
        p_admin_email: currentUser.email,
        p_admin_role: currentUser.role,
        p_target_email: sanitizedEmail,
        p_username: sanitizedEmail.split('@')[0],
        p_name: sanitizedName,
        p_role: newUser.role,
        p_phone: sanitizedPhone,
        p_password: sanitizedPassword,
        p_allowed_tabs: selectedTabs,
        p_status: 'Activo',
        p_action: 'upsert'
      }, 'registro de personal');

      if (authRes.ok) {
        applySyncedStaff(authRes, nextStaffUsers, nextPermissions);
        setShowAddUser(false);
        addLog(`Personal registrado: ${sanitizedName} (${newUser.role}) por ${currentUser?.name}.`);
        setNewUser({ name: '', email: '', role: 'Operador', password: '', phone: '', allowedTabs: defaultModulesForRole('Operador') });
        alert(`¡Colaborador ${sanitizedName} guardado con éxito!`);
        return;
      }

      const snapshotOk = await persistStaffSnapshot(nextStaffUsers, nextPermissions);
      if (snapshotOk) {
        applySyncedStaff(null, nextStaffUsers, nextPermissions);
        setShowAddUser(false);
        addLog(`Personal registrado: ${sanitizedName} (${newUser.role}) por ${currentUser?.name}.`);
        setNewUser({ name: '', email: '', role: 'Operador', password: '', phone: '', allowedTabs: defaultModulesForRole('Operador') });
        alert(authRes.offline
          ? `¡Colaborador ${sanitizedName} guardado con éxito!`
          : `Colaborador guardado en la base de datos (${authRes.error || 'sin cuenta Auth'}).`);
      } else {
        alert(`Error: no se pudo guardar en Supabase (${authRes.error || 'revisa tu conexión'}).`);
      }
    } finally {
      setIsSavingStaff(false);
    }
  };

  const handleToggleUserStatus = async (email) => {
    if (isSavingStaff) return;
    if (email === currentUser.email) {
      alert("No puedes suspender tu propia cuenta activa.");
      return;
    }
    const userToToggle = staffUsers.find(u => u.email === email);
    if (!userToToggle) return;
    const nextStatus = userToToggle.status === 'Activo' ? 'Suspendido' : 'Activo';
    const updated = staffUsers.map(u => u.email === email ? { ...u, status: nextStatus } : u);

    setIsSavingStaff(true);
    try {
      const authRes = await syncAdminMutation({
        p_admin_email: currentUser.email,
        p_admin_role: currentUser.role,
        p_target_email: email,
        p_username: userToToggle.username || email.split('@')[0],
        p_name: userToToggle.name,
        p_role: userToToggle.role,
        p_phone: userToToggle.phone || '',
        p_status: nextStatus,
        p_action: 'upsert'
      }, 'cambio de estado');

      if (authRes.ok) {
        applySyncedStaff(authRes, updated, staffPermissions);
        addLog(`Usuario ${userToToggle.name} cambiado a estado ${nextStatus} por ${currentUser?.name}.`);
        return;
      }
      const snapshotOk = await persistStaffSnapshot(updated);
      if (snapshotOk) {
        onUpdateStaffUsers(updated);
        addLog(`Usuario ${userToToggle.name} cambiado a estado ${nextStatus} por ${currentUser?.name}.`);
      } else {
        alert(`Error: no se pudo guardar el cambio de estado (${authRes.error || 'revisa tu conexión'}).`);
      }
    } finally {
      setIsSavingStaff(false);
    }
  };

  const handleDeleteUser = async (email) => {
    if (isSavingStaff) return;
    if (email === currentUser.email) {
      alert("No puedes eliminar tu propia cuenta activa.");
      return;
    }
    if (window.confirm("¿Seguro que deseas eliminar este usuario del personal?")) {
      const updated = staffUsers.filter(u => u.email !== email);
      const nextPermissions = { ...staffPermissions };
      delete nextPermissions[email];

      setIsSavingStaff(true);
      try {
        const authRes = await syncAdminMutation({
          p_admin_email: currentUser.email,
          p_admin_role: currentUser.role,
          p_target_email: email,
          p_action: 'delete'
        }, 'la eliminación de personal');

        if (authRes.ok) {
          applySyncedStaff(authRes, updated, nextPermissions);
          addLog(`Usuario con correo ${email} eliminado por ${currentUser?.name}.`);
          alert('Colaborador eliminado con éxito.');
          return;
        }
        const snapshotOk = await persistStaffSnapshot(updated, nextPermissions);
        if (snapshotOk) {
          applySyncedStaff(null, updated, nextPermissions);
          addLog(`Usuario con correo ${email} eliminado por ${currentUser?.name}.`);
        } else {
          alert(`Error: no se pudo eliminar en Supabase (${authRes.error || 'revisa tu conexión'}).`);
        }
      } finally {
        setIsSavingStaff(false);
      }
    }
  };

  const handleChangePasswordSubmit = async (e) => {
    e.preventDefault();
    if (isSavingStaff) return;
    const sanitizedPassword = sanitizeHTML(newPasswordForUser);
    if (!sanitizedPassword) {
      alert("La contraseña no puede estar vacía.");
      return;
    }
    if (sanitizedPassword.length < 6) {
      alert("La contraseña debe tener al menos 6 caracteres para Supabase Auth.");
      return;
    }

    const userToToggle = staffUsers.find(u => u.email === editingUserPassword);
    setIsSavingStaff(true);
    try {
      const authRes = await syncAdminMutation({
        p_admin_email: currentUser.email,
        p_admin_role: currentUser.role,
        p_target_email: editingUserPassword,
        p_username: userToToggle?.username || editingUserPassword.split('@')[0],
        p_name: userToToggle?.name || editingUserPassword.split('@')[0],
        p_role: userToToggle?.role || 'Vendedor',
        p_phone: userToToggle?.phone || '',
        p_status: userToToggle?.status || 'Activo',
        p_password: sanitizedPassword,
        p_action: 'upsert'
      }, 'la actualización de contraseña');
      if (!authRes.ok) {
        alert(`Error: no se pudo actualizar la contraseña (${authRes.error || 'revisa tu conexión'}).`);
        return;
      }
      if (Array.isArray(authRes.staffUsers)) onUpdateStaffUsers(authRes.staffUsers);
      alert("¡Contraseña actualizada con éxito!");
      addLog(`Contraseña de usuario ${editingUserPassword} actualizada por ${currentUser?.name}.`);
      setEditingUserPassword(null);
      setNewPasswordForUser('');
    } finally {
      setIsSavingStaff(false);
    }
  };

  const handleEditUserSubmit = async (e) => {
    e.preventDefault();
    if (!editingUser || isSavingStaff) return;
    
    const sanitizedName = sanitizeHTML(editingUser.name).trim();
    const sanitizedPhone = sanitizeHTML(editingUser.phone || '').trim();
    if (!sanitizedName) {
      alert("El nombre no puede estar vacío.");
      return;
    }

    const safeAllowedTabs = cleanModuleList(editingUser.allowedTabs, roleKey(editingUser.role));
    const targetEmailNorm = editingUser.email.toLowerCase().trim();
    const updatedStaff = staffUsers.map(u =>
      String(u.email || '').toLowerCase().trim() === targetEmailNorm
        ? { ...u, name: sanitizedName, role: editingUser.role, phone: sanitizedPhone, allowedTabs: safeAllowedTabs }
        : u
    );
    const nextPermissions = { ...staffPermissions, [editingUser.email]: safeAllowedTabs };
    const targetUser = staffUsers.find(u => String(u.email || '').toLowerCase().trim() === targetEmailNorm);

    setIsSavingStaff(true);
    try {
      const authRes = await syncAdminMutation({
        p_admin_email: currentUser.email,
        p_admin_role: currentUser.role,
        p_target_email: editingUser.email,
        p_username: targetUser?.username || editingUser.email.split('@')[0],
        p_name: sanitizedName,
        p_role: editingUser.role,
        p_phone: sanitizedPhone,
        p_allowed_tabs: safeAllowedTabs,
        p_status: targetUser?.status || 'Activo',
        p_action: 'upsert'
      }, 'la edición de personal');

      if (!authRes.ok) {
        const snapshotOk = await persistStaffSnapshot(updatedStaff, nextPermissions);
        if (!snapshotOk) {
          alert(`Error: no se pudieron guardar los cambios en Supabase (${authRes.error || 'revisa tu conexión'}).`);
          return;
        }
        applySyncedStaff(null, updatedStaff, nextPermissions);
      } else {
        applySyncedStaff(authRes, updatedStaff, nextPermissions);
      }

      if (String(editingUser.email || '').toLowerCase() === String(currentUser.email || '').toLowerCase()) {
        setCurrentUser({
          ...currentUser,
          name: sanitizedName,
          role: editingUser.role,
          phone: sanitizedPhone,
          allowedTabs: safeAllowedTabs
        });
      }

      addLog(`Colaborador ${editingUser.email} modificado (Rol: ${editingUser.role}, Tel: ${sanitizedPhone || 'sin teléfono'}) por ${currentUser?.name}.`);
      setEditingUser(null);
      alert(`¡Datos, teléfono y permisos de ${sanitizedName} guardados con éxito!`);
    } finally {
      setIsSavingStaff(false);
    }
  };

  if (currentUser && !isAdminUser(currentUser)) {
    return (
      <div className="glass" style={{ padding: '20px', color: 'var(--danger)' }}>
        ⚠️ Acceso Denegado. Solo el Administrador Principal puede gestionar el personal de trabajo.
      </div>
    );
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px' }}>
        <h3 style={{ margin: 0 }}>👥 Gestión de Personal (Colaboradores)</h3>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-secondary" style={{ padding: '8px 14px', fontSize: '0.8rem' }} onClick={handleCopyStaffSummary}>
            📋 Copiar Resumen
          </button>
          <button className="btn btn-primary" style={{ padding: '8px 14px', fontSize: '0.8rem' }} onClick={() => setShowAddUser(!showAddUser)}>
            {showAddUser ? 'Ocultar Formulario' : '➕ Registrar Nuevo Colaborador'}
          </button>
        </div>
      </div>

      {/* Formulario Crear */}
      {showAddUser && (
        <form onSubmit={handleAddUserSubmit} className="glass" style={{ padding: '15px', marginBottom: '20px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div className="form-group"><label>Nombre</label><input aria-label="Nombre" type="text" className="form-control" value={newUser.name} onChange={(e) => setNewUser({ ...newUser, name: e.target.value })} required /></div>
          <div className="form-group"><label>Correo Electrónico (Login)</label><input aria-label="Correo Electrónico (Login)" type="email" className="form-control" value={newUser.email} onChange={(e) => setNewUser({ ...newUser, email: e.target.value })} required /></div>
          <div className="form-group">
            <label>Rol de Trabajo</label>
            <select aria-label="Rol de Trabajo" className="form-control" value={newUser.role} onChange={(e) => setNewUser({ ...newUser, role: e.target.value, allowedTabs: defaultModulesForRole(e.target.value) })}>
              {ROLE_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </div>
          <div className="form-group">
            <label>Teléfono / WhatsApp (Motorizado / Personal)</label>
            <input aria-label="Teléfono / WhatsApp (Motorizado / Personal)" 
              type="tel" 
              className="form-control" 
              placeholder="Ej: 987654321" 
              value={newUser.phone || ''} 
              onChange={(e) => setNewUser({ ...newUser, phone: e.target.value })} 
            />
          </div>
          <div className="form-group">
            <label>Contraseña (opcional si es solo repartidor sin acceso al panel)</label>
            <input aria-label="Contraseña" type="password" className="form-control" placeholder="Mínimo 6 caracteres para ingresar al panel" value={newUser.password} onChange={(e) => setNewUser({ ...newUser, password: e.target.value })} />
          </div>
          <ModulePermissions
            role={newUser.role}
            allowedTabs={newUser.allowedTabs}
            onChange={(allowedTabs) => setNewUser({ ...newUser, allowedTabs })}
          />
          <button type="submit" className="btn btn-primary" style={{ padding: '8px' }} disabled={isSavingStaff}>{isSavingStaff ? 'Guardando…' : 'Guardar e Inscribir'}</button>
        </form>
      )}

      {/* Cambiar Clave */}
      {editingUserPassword && (
        <form onSubmit={handleChangePasswordSubmit} className="glass" style={{ padding: '15px', marginBottom: '20px', display: 'flex', flexDirection: 'column', gap: '10px', border: '1px solid var(--primary-color)' }}>
          <strong>Cambiar contraseña de: {editingUserPassword}</strong>
          <div className="form-group">
            <label>Nueva Clave de Acceso</label>
            <input aria-label="Nueva Clave de Acceso" type="password" className="form-control" value={newPasswordForUser} onChange={(e) => setNewPasswordForUser(e.target.value)} required />
          </div>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button type="submit" className="btn btn-primary" style={{ flex: 1, padding: '6px' }}>Actualizar Contraseña</button>
            <button type="button" className="btn btn-secondary" style={{ flex: 1, padding: '6px' }} onClick={() => setEditingUserPassword(null)}>Cancelar</button>
          </div>
        </form>
      )}

      {/* Formulario Editar Permisos y Datos */}
      {editingUser && (
        <form onSubmit={handleEditUserSubmit} className="glass" style={{ padding: '15px', marginBottom: '20px', display: 'flex', flexDirection: 'column', gap: '10px', border: '1px solid var(--secondary-color)' }}>
          <strong>✏️ Editar Permisos y Datos de: {editingUser.email}</strong>
          <div className="form-group">
            <label>Nombre Completo</label>
            <input aria-label="Nombre Completo" 
              type="text" 
              className="form-control" 
              value={editingUser.name} 
              onChange={(e) => setEditingUser({ ...editingUser, name: e.target.value })} 
              required 
            />
          </div>
          <div className="form-group">
            <label>Rol de Trabajo</label>
            <select aria-label="Rol de Trabajo" 
              className="form-control" 
              value={editingUser.role} 
              onChange={(e) => setEditingUser({ ...editingUser, role: e.target.value, allowedTabs: defaultModulesForRole(e.target.value) })}
            >
              {ROLE_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </div>
          <div className="form-group">
            <label>Teléfono / WhatsApp</label>
            <input aria-label="Teléfono / WhatsApp" 
              type="tel" 
              className="form-control" 
              placeholder="Ej: 987654321" 
              value={editingUser.phone || ''} 
              onChange={(e) => setEditingUser({ ...editingUser, phone: e.target.value })} 
            />
          </div>
          
          <ModulePermissions
            role={editingUser.role}
            allowedTabs={editingUser.allowedTabs}
            onChange={(allowedTabs) => setEditingUser({ ...editingUser, allowedTabs })}
          />

          <div style={{ display: 'flex', gap: '8px', marginTop: '5px' }}>
            <button type="submit" className="btn btn-primary" style={{ flex: 1, padding: '8px' }} disabled={isSavingStaff}>{isSavingStaff ? 'Guardando en la nube…' : 'Guardar Cambios'}</button>
            <button type="button" className="btn btn-secondary" style={{ flex: 1, padding: '8px' }} disabled={isSavingStaff} onClick={() => setEditingUser(null)}>Cancelar</button>
          </div>
        </form>
      )}

      {/* Tabla de Colaboradores */}
      <div className="glass admin-table-container">
        <table className="admin-table">
          <thead>
            <tr>
              <th>Colaborador</th>
              <th>Rol y módulos</th>
              <th>Estado</th>
              <th>Acciones</th>
            </tr>
          </thead>
          <tbody>
            {staffUsers.length === 0 ? (
              <tr><td colSpan="4" style={{ textAlign: 'center', color: 'var(--text-light)' }}>No hay colaboradores registrados.</td></tr>
            ) : (
              staffUsers.map(user => (
                <tr key={user.email}>
                  <td>
                    <strong>{user.name}</strong>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-light)' }}>{user.email}</div>
                    {user.phone && (
                      <div style={{ fontSize: '0.72rem', color: 'var(--delivery-ink)', fontWeight: 600, marginTop: '2px' }}>
                        📞 {user.phone}
                      </div>
                    )}
                  </td>
                  <td>
                    <span className="badge" style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)', color: 'var(--text-dark)' }}>{user.role}</span>
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-light)', marginTop: '4px' }}>{moduleSummary(user, staffPermissions)}</div>
                  </td>
                  <td>
                    <button 
                      className="admin-action-btn"
                      style={{ color: user.status === 'Suspendido' ? 'var(--danger)' : 'var(--success)' }}
                      onClick={() => handleToggleUserStatus(user.email)}
                    >
                      {user.status === 'Suspendido' ? '🔴 Suspendido' : '🟢 Activo'}
                    </button>
                  </td>
                  <td>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <button className="admin-action-btn" style={{ color: 'var(--primary-color)' }} onClick={() => {
                        const saved = staffPermissions[user.email];
                        const userPerms = Array.isArray(saved) ? cleanModuleList(saved, roleKey(user.role)) : defaultModulesForRole(user.role);
                        setEditingUser({
                          name: user.name,
                          email: user.email,
                          role: user.role,
                          phone: user.phone || '',
                          allowedTabs: userPerms
                        });
                      }}>✏️ Permisos</button>
                      <button className="admin-action-btn" style={{ color: 'var(--secondary-color)' }} onClick={() => setEditingUserPassword(user.email)}>🔑 Clave</button>
                      <button className="admin-action-btn" style={{ color: 'var(--danger)' }} onClick={() => handleDeleteUser(user.email)}>🗑️</button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function moduleSummary(user, staffPermissions) {
  const role = roleKey(user.role);
  if (role === 'admin') return 'Todos los módulos';
  const saved = staffPermissions[user.email];
  const ids = Array.isArray(saved) ? cleanModuleList(saved, role) : defaultModulesForRole(role);
  if (!ids.length) return 'Sin módulos';
  const names = ids.map(id => ADMIN_MODULES.find(m => m.id === id)?.label).filter(Boolean);
  return `${names.join(' · ')}${Array.isArray(saved) ? '' : ' (según rol)'}`;
}

// One checkbox per module, grouped like the menu. Modules the role cannot work in are
// shown disabled with the reason, so the owner sees each job's limits at a glance.
function ModulePermissions({ role, allowedTabs = [], onChange }) {
  const key = roleKey(role);
  if (key === 'admin') {
    return <p style={{ fontSize: '0.8rem', color: 'var(--text-light)', margin: 0 }}>El administrador tiene acceso a todos los módulos.</p>;
  }
  const allAssignable = ADMIN_MODULES.filter(m => !m.adminOnly && roleCanUse(key, m.id)).map(m => m.id);
  const allowed = new Set(allowedTabs);
  const toggle = (id) => {
    const next = new Set(allowed);
    if (next.has(id)) next.delete(id); else next.add(id);
    onChange(cleanModuleList([...next], key));
  };
  const setGroup = (ids, on) => {
    const next = new Set(allowed);
    ids.forEach(id => (on ? next.add(id) : next.delete(id)));
    onChange(cleanModuleList([...next], key));
  };
  return (
    <fieldset className="form-group" style={{ border: 'none', padding: 0, margin: 0 }}>
      <legend style={{ fontWeight: 'bold', fontSize: '0.8rem', marginBottom: '4px' }}>Módulos habilitados para esta persona</legend>
      <small style={{ display: 'block', color: 'var(--text-light)', fontSize: '0.74rem', marginBottom: '8px' }}>
        Elige exactamente qué módulos verá este colaborador (incluso puedes asignar funciones extra a un repartidor o limitar a un operador).
      </small>
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '8px' }}>
        <button type="button" className="btn btn-secondary" style={{ padding: '6px 10px', fontSize: '0.75rem' }} onClick={() => onChange(defaultModulesForRole(key))}>Según rol</button>
        <button type="button" className="btn btn-secondary" style={{ padding: '6px 10px', fontSize: '0.75rem' }} onClick={() => onChange(allAssignable)}>Marcar todos</button>
        <button type="button" className="btn btn-secondary" style={{ padding: '6px 10px', fontSize: '0.75rem' }} onClick={() => onChange([])}>Quitar todos</button>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
        {MODULE_GROUPS.map(group => {
          const modules = ADMIN_MODULES.filter(m => m.group === group.id && !m.adminOnly);
          if (!modules.length) return null;
          const usable = modules.filter(m => roleCanUse(key, m.id)).map(m => m.id);
          const allOn = usable.length > 0 && usable.every(id => allowed.has(id));
          return (
            <div key={group.id} style={{ border: '1px solid var(--border-color)', borderRadius: '10px', padding: '8px 10px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
                <strong style={{ fontSize: '0.8rem' }}>{group.label}</strong>
                {usable.length > 1 && (
                  <button type="button" className="admin-action-btn" style={{ fontSize: '0.72rem' }} onClick={() => setGroup(usable, !allOn)}>
                    {allOn ? 'Quitar todo' : 'Marcar todo'}
                  </button>
                )}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '6px', fontSize: '0.78rem' }}>
                {modules.map(mod => {
                  const canUse = roleCanUse(key, mod.id);
                  return (
                    <label key={mod.id} style={{ display: 'flex', alignItems: 'flex-start', gap: '6px', cursor: canUse ? 'pointer' : 'not-allowed', opacity: canUse ? 1 : 0.55 }}>
                      <input type="checkbox" checked={canUse && allowed.has(mod.id)} disabled={!canUse} onChange={() => toggle(mod.id)} style={{ marginTop: '2px' }} />
                      <span>
                        <span style={{ fontWeight: 600 }}>{mod.label}</span>
                        <small style={{ display: 'block', color: 'var(--text-light)', fontSize: '0.7rem' }}>{canUse ? mod.hint : 'No corresponde a este rol'}</small>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      <small style={{ display: 'block', color: 'var(--text-light)', fontSize: '0.7rem', marginTop: '6px' }}>Embudo y Personal son solo del administrador.</small>
    </fieldset>
  );
}
