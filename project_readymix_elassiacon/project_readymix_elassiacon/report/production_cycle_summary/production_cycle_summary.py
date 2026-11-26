import frappe

def execute(filters=None):
    if not filters:
        filters = {}

    columns = [
        {"label": "Customer ID", "fieldname": "customer_id", "fieldtype": "Link", "options": "Customer", "width": 150},
        {"label": "Customer Name", "fieldname": "customer_name", "fieldtype": "Data", "width": 180},
        {"label": "Time", "fieldname": "delivery_date", "fieldtype": "Date", "width": 120},
        {"label": "Mobile", "fieldname": "phone", "fieldtype": "Data", "width": 140},
        {"label": "Type", "fieldname": "structure_type", "fieldtype": "Data", "width": 150},
        {"label": "Pump", "fieldname": "pump", "fieldtype": "Data", "width": 120},
        {"label": "Structure", "fieldname": "mix_type", "fieldtype": "Data", "width": 130},
        {"label": "Site", "fieldname": "address", "fieldtype": "Data", "width": 250},
        {"label": "Mix", "fieldname": "item_code", "fieldtype": "Link", "options": "Item", "width": 150},
        {"label": "QC Lab", "fieldname": "qc_lab", "fieldtype": "Small Text", "width": 150},
        {"label": "Qty", "fieldname": "total_quantity", "fieldtype": "Float", "width": 120}
    ]

    conditions = []
    values = {}

    if filters.get("customer"):
        conditions.append("tc.customer = %(customer)s")
        values["customer"] = filters.get("customer")

    if filters.get("from_date"):
        conditions.append("tc.delivery_date >= %(from_date)s")
        values["from_date"] = filters.get("from_date")

    if filters.get("to_date"):
        conditions.append("tc.delivery_date <= %(to_date)s")
        values["to_date"] = filters.get("to_date")

    if filters.get("pump"):
        conditions.append("tc.pump = %(pump)s")
        values["pump"] = filters.get("pump")

    if filters.get("structure_type"):
        conditions.append("tc.structure_type = %(structure_type)s")
        values["structure_type"] = filters.get("structure_type")

    if filters.get("mix_type"):
        conditions.append("tc.mix_type = %(mix_type)s")
        values["mix_type"] = filters.get("mix_type")

    if filters.get("item_code"):
        conditions.append("tc.item_code = %(item_code)s")
        values["item_code"] = filters.get("item_code")

    where_clause = "WHERE tc.docstatus = 1"
    if conditions:
        where_clause += " AND " + " AND ".join(conditions)

    data = frappe.db.sql(f"""
        SELECT 
            tc.customer AS customer_id,
            c.customer_name,
            tc.delivery_date,
            c.mobile_no AS phone,
            tc.structure_type,
            tc.pump,
            tc.mix_type,
            tc.address,
            tc.item_code,
            tc.total_quantity,
            tc.qc_lab
        FROM `tabProduction Cycle` tc
        LEFT JOIN `tabCustomer` c ON c.name = tc.customer
        {where_clause}
        ORDER BY tc.delivery_date DESC
    """, values, as_dict=1)

    return columns, data
