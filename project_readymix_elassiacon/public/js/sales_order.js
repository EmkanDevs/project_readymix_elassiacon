// =====================================================================
// Sales Order Client Script (consolidated + app-injected)
// Path: project_readymix_elassiacon/public/js/sales_order.js
// Registered via hooks.py -> doctype_js["Sales Order"]
// =====================================================================

/*
 * Utilities
 */
function _split_code_name(val) {
    if (!val) return [null, null];
    const parts = String(val).split(':');
    const code = parts[0]?.trim() || null;
    const name = parts[1]?.trim() || code;
    return [code, name];
}

function _default_wh(frm) {
    // Prefer SO.set_warehouse if present; fall back to your default
    return frm.doc.set_warehouse || "Raw MA - SEC";
}

/*
 * Button: Create Production Cycles for items that don't have one yet
 * - Compares SO items against existing Production Cycle docs linked to this SO
 * - Adds a primary button if there are missing items
 */
frappe.ui.form.on("Sales Order", {
    refresh: function(frm) {
        // 1) Add button to create Production Cycles (only if submitted)
        if (frm.doc.docstatus === 1) {
            frappe.call({
                method: "frappe.client.get_list",
                args: {
                    doctype: "Production Cycle",
                    filters: { sales_order: frm.doc.name },
                    fields: ["name", "item_code"],
                    limit_page_length: 200
                },
                callback: function(r) {
                    const existing_items = (r.message || [])
                        .map(tc => _split_code_name(tc.item_code)[0])
                        .filter(Boolean);

                    const missing_items = (frm.doc.items || []).filter(it => {
                        const code = _split_code_name(it.item_code)[0];
                        return code && !existing_items.includes(code);
                    });

                    if (missing_items.length > 0) {
                        frm.add_custom_button(__("Create Production Cycles"), function() {
                            create_production_cycles(frm, missing_items);
                        }).addClass("btn-primary");
                    }
                }
            });
        }

        // 2) Filter BOM inside items grid by Customer (BOM.custom_customer == SO.customer)
        if (frm.fields_dict["items"] && frm.fields_dict["items"].grid) {
            const grid = frm.fields_dict["items"].grid;
            const bom_field = grid.get_field("bom");
            if (bom_field) {
                bom_field.get_query = function(doc, cdt, cdn) {
                    return { filters: { custom_customer: frm.doc.customer } };
                };
            }
        }
    },

    onload: function(frm) {
        // Auto set values for "Primary Sales"
        if (frm.doc.custom_sales_type === "Primary Sales") {
            if (!frm.doc.set_warehouse) {
                frm.set_value('set_warehouse', "Aramex Warehouse - LTIE");
            }
            if (!frm.doc.selling_price_list) {
                frm.set_value('selling_price_list', "Selling Price list CS Primary 28/10/2024");
            }
        }
    },

    // Live credit check when customer changes
    customer: async function(frm) {
        try {
            if (!frm.doc.customer) return;

            // Reset UI fields
            frm.set_value('custom_customer_debts', 0);
            frm.set_value('custom_credit_limit', 0);

            // 1) Customer doc
            const customer = await frappe.db.get_doc('Customer', frm.doc.customer);
            const account_type = customer.custom_account_type;

            // Only for "Credit" accounts
            if (account_type !== 'Credit') return;

            // 2) Sum of credit_limits child table
            let total_credit_limit = 0;
            if (Array.isArray(customer.credit_limits)) {
                customer.credit_limits.forEach(row => {
                    total_credit_limit += flt(row.credit_limit || 0);
                });
            }
            frm.set_value('custom_credit_limit', total_credit_limit);

            // 3) Unpaid Sales Invoices
            const invoices = await frappe.db.get_list('Sales Invoice', {
                filters: [
                    ['customer', '=', frm.doc.customer],
                    ['docstatus', '=', 1],
                    ['outstanding_amount', '>', 0]
                ],
                fields: ['outstanding_amount']
            });

            let total_debt = 0;
            (invoices || []).forEach(inv => {
                total_debt += flt(inv.outstanding_amount);
            });
            frm.set_value('custom_customer_debts', total_debt);

            // 4) Warn if exceeded
            if (total_debt > total_credit_limit) {
                frappe.msgprint({
                    title: __('Credit Limit Exceeded'),
                    message: __(
                        'Debts: <b>{0}</b> exceed credit limit: <b>{1}</b>',
                        [total_debt, total_credit_limit]
                    ),
                    indicator: 'red'
                });
            }
        } catch (err) {
            console.error("Credit check error:", err);
            frappe.msgprint(__("Error calculating credit limit or customer debts. Check console."));
        }
    }
});

/*
 * Child table tweaks:
 * - When adding an item row and SO is Primary Sales → set UOM to CS
 */
frappe.ui.form.on('Sales Order Item', {
    items_add: function(frm, cdt, cdn) {
        const row = frappe.get_doc(cdt, cdn);
        if (frm.doc.custom_sales_type === "Primary Sales") {
            row.uom = 'CS';
            frm.refresh_field('items');
        }
    }
});

/*
 * Create Production Cycles (sequentially) for the provided item rows
 * - For each item, resolve default active BOM
 * - Expand BOM to components with quantities for the SO item qty
 * - Fetch stock from Bin (warehouse = SO.set_warehouse or fallback)
 * - Insert Production Cycle with material_validation child table
 */
function create_production_cycles(frm, items) {
    let created = 0;
    let errors = 0;

    const wh = _default_wh(frm);

    function processNext(i) {
        if (i >= items.length) {
            frappe.show_alert({
                message: __("Created {0} Production Cycles, {1} errors", [created, errors]),
                indicator: created > 0 ? 'green' : 'red'
            });
            frm.reload_doc();
            return;
        }

        const it = items[i];
        const [item_code, item_name] = _split_code_name(it.item_code);
        const sales_order_qty = it.qty;

        // 1) Find default active BOM for this item
        frappe.call({
            method: "frappe.client.get_value",
            args: {
                doctype: "BOM",
                filters: { item: item_code, is_active: 1, is_default: 1 },
                fieldname: ["name", "company"]
            },
            callback: function(bom_r) {
                if (!bom_r.message || !bom_r.message.name) {
                    errors++;
                    frappe.msgprint(__("No active default BOM found for item {0}", [item_code]));
                    processNext(i + 1);
                    return;
                }

                const bom_name = bom_r.message.name;
                const company = bom_r.message.company || frm.doc.company;

                // 2) Expand BOM items
                frappe.call({
                    method: "erpnext.manufacturing.doctype.bom.bom.get_bom_items",
                    args: {
                        item_code: item_code,
                        qty: 1,         // quantities per 1 finished good
                        bom: bom_name,
                        company: company
                    },
                    callback: function(bom_items_r) {
                        if (bom_items_r.exc) {
                            errors++;
                            frappe.msgprint(__("Failed to get BOM items for {0}: {1}", [item_code, bom_items_r.exc]));
                            processNext(i + 1);
                            return;
                        }

                        const bom_items = bom_items_r.message || [];
                        const material_validation_items = [];
                        let idx = 0;

                        function nextBom() {
                            if (idx >= bom_items.length) {
                                // 3) Insert Production Cycle
                                const doc = {
                                    doctype: "Production Cycle",
                                    sales_order: frm.doc.name,
                                    customer: frm.doc.customer,
                                    delivery_date: frm.doc.delivery_date,
                                    item_code: item_code,
                                    item_name: item_name || item_code,
                                    total_quantity: sales_order_qty,
                                    remaining_quantity: sales_order_qty,
                                    address: frm.doc.custom_site_address,
                                    material_validation: material_validation_items,
                                    company: company,
                                    warehouse: wh,
                                    mix_type: frm.doc.custom_concrete_mix_type,
                                    structure_type: frm.doc.custom_structure_type
                                };

                                frappe.call({
                                    method: "frappe.client.insert",
                                    args: { doc },
                                    callback: function(ins_r) {
                                        if (ins_r.exc) {
                                            errors++;
                                            frappe.msgprint(
                                                __("Failed to create Production Cycle for item {0}: {1}", [item_code, ins_r.exc])
                                            );
                                        } else {
                                            created++;
                                        }
                                        processNext(i + 1);
                                    },
                                    freeze: true,
                                    freeze_message: __("Creating Production Cycle {0} of {1}", [i + 1, items.length])
                                });

                                return;
                            }

                            const b = bom_items[idx];
                            const required_qty = flt(b.qty) * flt(sales_order_qty);
                            const cleaned_code = _split_code_name(b.item_code)[0];

                            // 2b) Stock check from Bin in selected/default warehouse
                            frappe.call({
                                method: "frappe.client.get_value",
                                args: {
                                    doctype: "Bin",
                                    filters: { item_code: cleaned_code, warehouse: wh },
                                    fieldname: ["actual_qty"]
                                },
                                callback: function(bin_r) {
                                    let available_qty = 0;
                                    if (bin_r.message && bin_r.message.actual_qty != null) {
                                        available_qty = flt(bin_r.message.actual_qty);
                                    }

                                    material_validation_items.push({
                                        item_code: b.item_code,
                                        item_name: b.item_name,
                                        required_qty: required_qty,
                                        available_qty: available_qty,
                                        validated_quantity: 0,
                                        allow_zero_valuation_rate: b.allow_zero_valuation_rate || 0
                                    });

                                    idx++;
                                    nextBom();
                                }
                            });
                        }

                        nextBom();
                    },
                    freeze: true
                });
            },
            freeze: true
        });
    }

    processNext(0);
}
