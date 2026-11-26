// ===== helpers =====
const flt = (v) => (isNaN(parseFloat(v)) ? 0 : parseFloat(v));

// Recalc a single row total
function compute_row_total(cdt, cdn) {
  const row = locals[cdt][cdn];
  const rowTotal = flt(row.qty) * flt(row.rate);
  frappe.model.set_value(cdt, cdn, 'total', rowTotal);
}

// Sum child totals -> parent total_rate, then compute subtotal using margin
function compute_parent_totals(frm) {
  const rows = frm.doc.mix_design_items || [];

  // Sum of row totals
  let total_rate = 0;
  rows.forEach(r => total_rate += flt(r.total));

  frm.set_value('total_rate', total_rate);

  // ---- choose ONE margin interpretation ----
  // If Margin is a PERCENT field (e.g., 15 means 15%):
  const margin_value = flt(frm.doc.margin) / 100.0;

  // If Margin is a FLOAT multiplier (e.g., 0.15 means 15%):
  // const margin_value = flt(frm.doc.margin);

  // subtotal = total_rate * margin
  frm.set_value('subtotal', total_rate * margin_value);
}

// ===== Parent: Mix Design =====
frappe.ui.form.on('Mix Design', {
  onload: function (frm) {
    // existing dynamic filter
    if (frm.fields_dict['mix_design_items'] && frm.fields_dict['mix_design_items'].grid) {
      const grid = frm.fields_dict['mix_design_items'].grid;
      const field = grid.get_field('reference_item');
      if (field) {
        field.get_query = function (doc, cdt, cdn) {
          const row = locals[cdt][cdn];
          return { filters: { item_group: row.category || undefined } };
        };
      }
    }

    // initial compute
    compute_parent_totals(frm);
  },

  refresh: function (frm) {
    compute_parent_totals(frm);

    if (frm.doc.status === 'Submitted' && frm.doc.docstatus === 1) {
      frm.add_custom_button(__('Create Special Mix'), () => {
        frappe.prompt(
          [{ label: 'Finished Item', fieldname: 'item', fieldtype: 'Link', options: 'Item', reqd: 1 }],
          function (values) {
            frappe.model.with_doctype('BOM', () => {
              let bom = frappe.model.get_new_doc('BOM');
              bom.item = values.item;
              bom.custom_special_mix = 1;
              bom.is_active = 0;
              bom.is_default = 0;
              bom.custom_md = frm.doc.name;
              bom.company = frm.doc.company || "Saad Ali Alessa Company for Concrete and Block";
              bom.quantity = flt(frm.doc.quantity) || 1;
              if (frm.doc.customer) bom.custom_customer = frm.doc.customer;

              bom.items = [];
              (frm.doc.mix_design_items || []).forEach(row => {
                const child = frappe.model.add_child(bom, 'BOM Item', 'items');
                child.item_code = row.reference_item;
                child.qty = flt(row.qty) || 0;
                child.uom = row.unit || 'Kg';
                if (row.rate != null) child.rate = flt(row.rate);
              });

              frappe.set_route('Form', 'BOM', bom.name);
            });
          },
          __('Create Special BOM'),
          __('Create')
        );
      }).addClass('btn-primary');
    }
  },

  // Keep totals correct on save/import too
  validate: function (frm) {
    compute_parent_totals(frm);
  },

  // Recompute subtotal when margin changes
  margin: function (frm) {
    compute_parent_totals(frm);
  }
});

// ===== Child: Mix Design Item =====
frappe.ui.form.on('Mix Design Item', {
  // keep your SG/volume logic
  reference_item: function (frm, cdt, cdn) {
    const row = frappe.get_doc(cdt, cdn);
    if (!row.reference_item) {
      compute_row_total(cdt, cdn);
      compute_parent_totals(frm);
      return;
    }

    frappe.db.get_value("Item", row.reference_item, "custom_specific_gravity")
      .then(({ message }) => {
        const sg = flt(message?.custom_specific_gravity) || 0;
        if (sg) {
          frappe.model.set_value(cdt, cdn, "specific_gravity", sg);
          if (flt(row.qty)) {
            const volume = flt(row.qty) / sg;
            frappe.model.set_value(cdt, cdn, "volume", volume.toFixed(3));
          }
        } else {
          frappe.model.set_value(cdt, cdn, "specific_gravity", 0);
          if (row.qty) frappe.model.set_value(cdt, cdn, "volume", 0);
        }
      })
      .finally(() => {
        compute_row_total(cdt, cdn);
        compute_parent_totals(frm);
      });
  },

  qty: function (frm, cdt, cdn) {
    const row = frappe.get_doc(cdt, cdn);
    if (flt(row.qty) && flt(row.specific_gravity)) {
      const volume = flt(row.qty) / flt(row.specific_gravity);
      frappe.model.set_value(cdt, cdn, "volume", volume.toFixed(3));
    } else {
      frappe.model.set_value(cdt, cdn, "volume", 0);
    }
    compute_row_total(cdt, cdn);
    compute_parent_totals(frm);
  },

  rate: function (frm, cdt, cdn) {
    compute_row_total(cdt, cdn);
    compute_parent_totals(frm);
  },

  mix_design_items_add: function (frm, cdt, cdn) {
    compute_row_total(cdt, cdn);
    compute_parent_totals(frm);
  },

  mix_design_items_remove: function (frm) {
    compute_parent_totals(frm);
  }
});
